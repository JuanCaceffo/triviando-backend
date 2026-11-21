# Pruebas de carga — entorno QA

Runbook para levantar un entorno QA con paridad de configuración respecto de
producción y ejecutar pruebas de carga con k6.

## Entorno desplegado (as-built, 2026-11-21)

| Ítem | Valor |
|---|---|
| Host | VM `triviando-qa` (Gen 2) sobre PCDESKTOP, Ubuntu 24.04.5 |
| IP | `192.168.0.50` (estática), 8 vCPU / 8 GB / 80 GB |
| Acceso | `qa@192.168.0.50` con clave SSH |
| Dominio | `qa.triviando.com.ar` (A, DNS only, TLS Let's Encrypt vía DNS-01) |
| Stack | Traefik + backend (perfil `qa`) + frontend + MySQL 8.4 + MailHog |
| Datos | 200 usuarios `qa-load-*`, 30 `qa-prem-*`, 1 tópico por usuario |

Cómo se construyó (para reproducirlo o rehacerlo):

1. Imagen **cloud genérica** `noble-server-cloudimg-amd64.img` convertida a VHDX:
   `qemu-img convert -f qcow2 -O vhdx -o subformat=dynamic noble.img noble.vhdx`.
   No usar la variante `-azure.vhd`: solo acepta el datasource de Azure e ignora
   el seed de NoCloud (arranca por DHCP y sin SSH).
2. VM Gen 2, Secure Boot off, disco de arranque en SCSI 0/0 y un disco FAT32
   etiquetado `cidata` en SCSI 0/1 con `user-data`, `meta-data` y
   `network-config` (usuario `qa`, clave SSH, IP fija, Docker).
3. `Resize-VHD` a 80 GB + `growpart`/`resize2fs` dentro de la VM. La imagen
   viene con 2,3 GB: sin esto, `apt` falla a mitad de instalación.
4. `docker compose` en `~/triviando` con `.env.qa` convertido a LF
   (`sed -i 's/\r$//' .env.qa`); si el archivo viene de Windows con CRLF, los
   valores quedan con `\r` y se rompen dominio, token y contraseñas.

Nota de paridad: prod y QA corren MySQL **8.4.13** (ambos usan el tag
`mysql:8`), y el backend con `-Xmx512m`.

Resultados de las corridas: [`RESULTS.md`](RESULTS.md).

## Topología

```
qa-host (VM Ubuntu sobre PCDESKTOP, 192.168.0.50)
┌───────────────────────────────────────────────┐
│ traefik :80/:443  ── qa.triviando.com.ar      │
│ backend  (Xmx512m, Hikari 5, perfil qa)       │
│ frontend (Next standalone)                    │
│ mysql 8  (defaults: buffer pool 128 MB)       │
│ mailhog  (UI en 127.0.0.1:8025)               │
└───────────────────────────────────────────────┘
        ▲ HTTPS
laptop (192.168.0.9, cableada) — k6
```

Paridad con prod (verificado el 2026-11-21 en `192.168.0.39`):

| Ítem | Prod | QA |
|---|---|---|
| JVM | `-Xms256m -Xmx512m` | igual |
| Hikari pool | 5 | 5 (`application-qa.yml`) |
| MySQL | 8, buffer pool 128 MB, max_connections 151 | igual |
| Límites de contenedor | ninguno | ninguno |
| Perfil Spring | `prod` | `qa` (IA stubbeada + métricas) |

Diferencias deliberadas: IA stubbeada (sin costo ni rate limits), JWT 8 h,
mail a MailHog, actuator para medir.

## 1. Provisionar la VM

En PCDESKTOP (Windows 11 Pro), PowerShell **como administrador**:

```powershell
Enable-WindowsOptionalFeature -Online -FeatureName Microsoft-Hyper-V-All -All -NoRestart
Restart-Computer
```

Después del reinicio, crear el switch externo (bridge) y la VM:

```powershell
# Ojo: crear el switch corta la red del host unos segundos
New-VMSwitch -Name "LAN" -NetAdapterName "Ethernet" -AllowManagementOS $true

New-VM -Name triviando-qa -Generation 2 -MemoryStartupBytes 8GB `
  -SwitchName LAN -NewVHDPath "C:\VMs\triviando-qa\disk.vhdx" -NewVHDSizeBytes 80GB
Set-VMProcessor triviando-qa -Count 8
Set-VMMemory triviando-qa -DynamicMemoryEnabled $false

# Instalar Ubuntu Server 24.04 desde ISO
Add-VMDvdDrive triviando-qa -Path "C:\ISOs\ubuntu-24.04-live-server-amd64.iso"
$dvd = Get-VMDvdDrive triviando-qa
Set-VMFirmware triviando-qa -FirstBootDevice $dvd
Start-VM triviando-qa
```

En la instalación: sin LVM, disco completo, OpenSSH server activado.

Dentro de la VM:

```bash
sudo apt update && sudo apt upgrade -y
sudo apt install -y docker.io docker-compose-v2 git curl nodejs
sudo usermod -aG docker "$USER" && newgrp docker
```

Reservar IP fija `192.168.0.50` en el router (o netplan) antes de seguir.

## 2. DNS y certificado

En Cloudflare (la zona ya está ahí):

1. DNS → Add record → **A**, name `qa`, IPv4 `192.168.0.50`,
   Proxy status **DNS only (nube gris)**. Naranja rompe ACME y SSE.
2. My Profile → API Tokens → Create Token → *Edit zone DNS*,
   Zone Resources: `triviando.com.ar`. Copiar el token.

Comprobar desde la LAN:

```powershell
Resolve-DnsName qa.triviando.com.ar
```

## 3. Desplegar el stack

Copiar al host de QA: `docker-compose.qa.yml`, `.env.qa.example`, y los dos repos
(`triviando-backend`, `triviando-front`) en la misma carpeta.

```bash
cd ~/triviando
cp .env.qa.example .env.qa
nano .env.qa          # QA_DOMAIN, ACME_EMAIL, CF_DNS_API_TOKEN, JWT_SECRET_KEY, claves MySQL
docker compose -f docker-compose.qa.yml --env-file .env.qa up -d --build
docker compose -f docker-compose.qa.yml ps
```

`QA_STUBS_ENABLED=true` es obligatorio para que el perfil `qa` arranque: es la
guarda que evita servir preguntas sintéticas si el perfil se activa por error en
producción.

Verificación:

```bash
curl -s http://127.0.0.1:9091/api/v1/actuator/health
# {"status":"UP","groups":["liveness","readiness"]}
curl -sk -o /dev/null -w '%{http_code}\n' https://qa.triviando.com.ar/api/v1/users/ranking
# 401 (sin token) — el TLS y el ruteo funcionan
```

## 4. Seed

En el host de QA:

```bash
cd ~/triviando/triviando-backend/loadtest

# 200 usuarios FREE + 30 PREMIUM
node seed/seed.mjs --base http://127.0.0.1:9091

# Promover PREMIUM (necesario para crear salas)
bash seed/promote-premium.sh

# Un tópico con 10 preguntas por usuario
node seed/seed.mjs --topics --base http://127.0.0.1:9091
```

Los usuarios son `qa-load-0001..0200` y `qa-prem-0001..0030`, contraseña
`QaLoad123!`. k6 los deriva por número de VU: no hay archivo de datos.

Importante: promover **antes** de que k6 haga login, porque el rol viaja en el
JWT.

## 5. k6

En la laptop generadora (cableada):

```powershell
winget install --id Grafana.k6 --exact
k6 version
```

Para SSE hace falta la extensión `xk6-sse`. Con k6 moderno alcanza con el
import (`k6/x/sse`); si la versión no la resuelve sola:

```bash
go install go.k6.io/xk6/cmd/xk6@latest
xk6 build --with github.com/phymbert/xk6-sse
```

## 6. Orden de corridas

```powershell
cd triviando-backend\loadtest
$env:QA_HOST_IP = "192.168.0.50"

# 1. Smoke (debe pasar con 0 errores)
k6 run k6/smoke.js

# 2. Carga base (50 VUs)
k6 run -e VUS_TARGET=50 k6/load-rest.js

# 3. Estrés (buscar el breakpoint)
k6 run -e MAX_VUS=200 k6/stress.js

# 4. Salas + SSE (1 sala x 10 jugadores; subir de a poco)
k6 run -e ROOMS=1 -e PLAYERS=10 k6/rooms-sse.js

# 5. Generación con IA stubbeada
k6 run -e VUS_TARGET=10 k6/generate.js

# 6. Soak (1 h)
k6 run -e VUS_TARGET=25 -e DURATION=1h k6/soak.js
```

### Generación: contención de Hikari

`LLMApiClientService.generate()` es `@Transactional` y hace **dos llamadas al
LLM dentro de la transacción**. Con el stub en 0 ms no se nota; con latencia
realista, cada generación retiene una conexión del pool (5) durante segundos.
Con 5+ generaciones concurrentes el resto de la API se queda sin conexiones.

Para reproducirlo: `QA_LLM_DELAY_MS=15000` en `.env.qa`, recrear el backend y

```powershell
k6 run -e GEN_VUS=6 k6/generate-contention.js
```

El threshold de `GET /users/ranking` falla a propósito: es la evidencia. El fix
de fondo es mover la llamada al LLM fuera de la transacción (persistir en una
transacción corta aparte), no subir el pool.

### Salas y SSE: binario parcheado

`xk6-sse` v0.2.0 (la que resuelve k6 v2) tiene un bug: pasa `**Client` a
JavaScript y el objeto llega **vacío**, sin `on`/`close`
(`rt.ToValue(&client)` en `sse.go`). Síntoma: `TypeError: Object has no member 'on'`.

Workaround (usado en este entorno): parchear esa línea a `rt.ToValue(client)` y
compilar con xk6.

```powershell
winget install --id GoLang.Go --exact
git clone --depth 1 --branch v0.2.0 https://github.com/phymbert/xk6-sse "$env:TEMP\qa\xk6-sse"
# editar $env:TEMP\qa\xk6-sse\sse.go: rt.ToValue(&client) -> rt.ToValue(client)
go install go.k6.io/xk6/cmd/xk6@latest
$env:USERPROFILE\go\bin\xk6.exe build --with "github.com/phymbert/xk6-sse=$env:TEMP\qa\xk6-sse" -o "$env:TEMP\qa\k6-sse.exe"
"$env:TEMP\qa\k6-sse.exe" run -e ROOMS=1 -e PLAYERS=10 k6/rooms-sse.js
```

Notas del escenario de salas:

- `START_PLAYERS` (default = `PLAYERS`) hace que el anfitrión espere a todos
  antes de iniciar. Si arranca antes, los que llegan tarde reciben 409 y la
  prueba mide una carrera, no la app.
- Al terminar, cada VU hace `POST /rooms/{code}/leave`; el anfitrión cierra la
  sala. Sin esto, las salas quedan activas 15–60 min y bloquean la corrida
  siguiente ("una sala por jugador").

Mientras corre, mirar en el host de QA:

```bash
docker stats
curl -s http://127.0.0.1:9091/api/v1/actuator/prometheus | grep -E 'hikaricp|http_server_requests'
docker compose -f docker-compose.qa.yml logs -f backend
```

## 7. SLOs de referencia

| Métrica | Objetivo |
|---|---|
| p95 lecturas | < 300 ms |
| p95 escrituras | < 800 ms |
| p95 login | < 500 ms |
| Error rate | < 1 % |
| 5xx | 0 |
| Hikari esperando | ~0 |
| SSE conectado | > 98 % |

Hipótesis a validar: el primer límite es `maximum-pool-size: 5`, no la CPU.
Con el backend en 484 MB de RSS en reposo y `Xmx512m`, el segundo es GC.

## 8. Reset

```bash
docker compose -f docker-compose.qa.yml --env-file .env.qa down -v
docker compose -f docker-compose.qa.yml --env-file .env.qa up -d --build
```

`down -v` borra el volumen de MySQL; el seed se vuelve a correr.

## 9. Troubleshooting

| Síntoma | Causa probable |
|---|---|
| Certificado no emitido | Token de Cloudflare sin `Zone.DNS:Edit`, o registro en naranja |
| `403` al crear sala | Usuario no promovido, o token emitido antes de promover |
| `401` a mitad de prueba | JWT vencido (en QA son 8 h) |
| SSE conecta pero no llegan eventos | Middleware de compresión en `/api`, o proxy bufferizando |
| `room_sse_connected` bajo | Límite de file descriptors en la laptop (400 VUs = 400 conexiones) |
| p99 alto y errático | Generador en WiFi, o Windows Update/Defender en el host |

## 10. Limitaciones conocidas

- El stub de IA no mide OpenAI: para eso, una corrida aparte con 5–10
  concurrentes y API key real.
- Salas con SSE en memoria y una sola instancia: el techo es vertical.
- La VM es Zen 3 a 8 vCPU contra 12 hilos Zen+ en prod: no es paridad exacta de
  cómputo, solo de configuración.
