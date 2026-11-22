# Resultados de pruebas de carga — QA

Fecha: 2026-11-21. Entorno: VM `triviando-qa` (Ubuntu 24.04, 8 vCPU / 8 GB,
Zen 3), backend perfil `qa` con `-Xmx512m` y Hikari 5, MySQL 8.4.13 con
defaults, Traefik + TLS. Generador: laptop `192.168.0.9` por WiFi (AC 8265),
k6 v2 con `xk6-sse` parcheado. IA stubbeada (sin OpenAI).

## REST

| VUs | Duración | Requests | RPS | p95 lectura | p95 escritura | p95 login | Errores |
|---|---|---|---|---|---|---|---|
| 20 | 3m33s | 13.162 | 61,6 | 18,4 ms | 19,4 ms | 83,6 ms | 0 % |
| 100 | 5m07s | 94.261 | 306,5 | 18,3 ms | 24,0 ms | 89,8 ms | 0 % |
| 200 | 5m15s | 186.845 | **593,1** | **21,9 ms** | **44,0 ms** | 83,6 ms | **0 %** |

Escala prácticamente lineal de 20 a 200 VUs, sin errores. El máximo observado
fue 879 ms (outlier aislado de una escritura).

## Salas + SSE

| Salas × jugadores | VUs | SSE OK | Eventos SSE | Respuestas | Errores resp. | Partido | p95 respuesta |
|---|---|---|---|---|---|---|---|
| 1 × 10 | 10 | 10/10 | 1.243 | 95 | 0 | 1m25s | 237 ms |
| 3 × 20 | 60 | 60/60 | 13.651 | 565 | 0 | 1m28s | 953 ms |
| 5 × 20 | 100 | 100/100 | 22.252 | 925 | 4 (409) | 1m30s | 1,11 s |
| 10 × 20 | 200 | 200/200 | 47.708 | 2.000 | 0 | 1m36s | **1,8 s** |

Los 4 errores de la corrida de 100 jugadores son 409 de respuestas que llegaron
después del cierre de ronda (carrera del cliente, no error del servidor). El
resto de las corridas terminó con 0 errores y 100 % de streams conectados.

Un partido de 10 preguntas dura ~1m30s porque las rondas se cierran apenas
todos los conectados responden; el reveal fijo de 8 s domina el tiempo.

## Generación de tópicos (IA stubbeada)

10 concurrentes, `POST /preguntas/generate` (inserta 10 preguntas + tópico):
p95 **240 ms**, 0 errores.

## Contención de Hikari en generación (hallazgo del review)

`LLMApiClientService.generate()` es `@Transactional` y hace dos llamadas al LLM
**dentro de la transacción**. Con el stub en 0 ms no se nota. Se repitió con
`QA_LLM_DELAY_MS=15000` (latencia realista) y 6 generaciones concurrentes:

| Escenario | Baseline | Con contención |
|---|---|---|
| Generaciones concurrentes | 10/10 OK (p95 240 ms) | **5 OK, 1 falló** por timeout de pool (30 s) |
| `GET /users/ranking` en paralelo | p95 18 ms | **p95 7,61 s**, máximo 25,26 s |

Con pool 5, cada generación retiene una conexión ~30 s (dos llamadas de 15 s).
Seis concurrentes agotan el pool y bloquean **todas** las demás rutas que tocan
la base. Es un riesgo de prod, no del entorno de QA: el stub solo lo escondía.

Fix recomendado: sacar la llamada al LLM de la transacción (generar fuera,
persistir en una transacción corta) y/o limitar las generaciones concurrentes
con un bulkhead, para que nunca consuman el pool completo.

## Soak (1 hora, 25 VUs)

| Métrica | Valor |
|---|---|
| Requests | 205.046 (56,9 req/s), **0 errores** |
| p95 lectura | **20,1 ms** (máx 1,81 s) |
| Heap (JVM) | 61,5 → 182,5 MB (máx 199,3); sierra con GC, sin tendencia creciente |
| RSS backend | 513,6 → 535,1 MB (máx 535,4) |
| GC | 678 pausas young, **1,0 s acumulado** en la hora |
| Hikari | 0 timeouts, `pending` 0 |

Con `Xmx512m` el heap se mantiene por debajo de 200 MB y el RSS no crece: no
hay evidencia de fuga de memoria ni degradación sostenida. La latencia tampoco
se degrada (p95 20 ms al final, igual que al principio).

## Métricas de plataforma

| Métrica | Valor |
|---|---|
| Hikari adquisiciones | 516.863, espera promedio **0,54 ms**, máximo 1,1 s, 0 timeouts, `pending` 0 en las muestras |
| GC (acumulado de todas las corridas) | 678 pausas young, **1,13 s** acumulados |
| CPU backend | ~1 core con 200 jugadores |
| CPU MySQL | ~0,4 core |
| CPU Traefik | ~0,06 core |
| Memoria backend | 590 MB RSS con `Xmx512m` |

## Conclusiones

1. **La API REST no tiene problema de capacidad en este entorno.** 593 req/s con
   p95 22 ms y cero errores. Hikari 5 alcanza para este perfil porque las
   escrituras son baratas (~25 % del tráfico).
2. **Las salas escalan, pero la latencia crece con jugadores por sala, no con el
   total de usuarios.** Con 20 jugadores por sala el p95 de respuestas pasa de
   237 ms (10 jugadores) a 1,8 s (200 jugadores en 10 salas). El patrón apunta
   al **fan-out de snapshots**: cada respuesta publica un snapshot completo a
   todos los conectados (O(jugadores) por respuesta, 2.000 envíos por ronda con
   10 salas × 20).
3. **Hikari no es el cuello de botella en REST ni en salas**: la espera promedio
   de conexión es 0,5 ms y no hubo timeouts ni cola sostenida. **En generación sí
   lo es**: el `@Transactional` que envuelve las dos llamadas al LLM retiene una
   conexión durante segundos y, con 5 concurrentes, deja al resto de la API sin
   pool (ver sección de contención).
4. **GC y memoria están bajo control.** En el soak de 1 hora el heap se mantuvo
   entre 51 y 199 MB, el RSS no creció (513 → 535 MB) y las pausas de GC sumaron
   **1 segundo** en total. No hubo OOM ni degradación de latencia.
5. **SSE es una sola instancia en memoria**: la capacidad es vertical. 200
   streams concurrentes funcionaron; el techo siguiente es probar 400
   (10 salas × 40, el máximo por sala).

## Recomendaciones

- **Coalescing de snapshots** por sala (publicar como máximo cada 100–200 ms, o
  mandar deltas por jugador) para bajar el p95 de respuestas en salas grandes.
  Es el cambio con mejor relación impacto/riesgo.
- **Sacar el LLM de la transacción** en `LLMApiClientService.generate()`: hoy una
  generación lenta bloquea una conexión del pool por cada llamada al proveedor.
  Es el riesgo de prod más serio que apareció en estas pruebas.
- No tocar Hikari todavía: no hay evidencia de saturación. Si se sube, validar
  `max_connections` de MySQL y la RAM del contenedor.
- Si se apunta a más de 200 jugadores simultáneos por instancia, subir heap
  (`-Xmx768m`/`1g`) y repetir la prueba de salas.
- Monitorear en prod `hikaricp_connections_pending`, pausas de GC y RSS.

## Limitaciones de esta medición

- La VM es Zen 3 a 8 vCPU; prod es Zen+ a 12 hilos. La configuración es
  idéntica (Xmx512m, Hikari 5, MySQL 8.4), pero el cómputo no es equivalente.
- La IA está stubbeada: no mide latencia ni costo de OpenAI.
- El generador está en WiFi: agrega jitter y hace los resultados conservadores.
- Salas con SSE en memoria y una sola instancia: no se probó escalado horizontal.
- **Logging:** prod tiene `org.hibernate.SQL: INFO` y `BasicBinder: TRACE`
  (`application-prod.yml:14-15`), QA usa `WARN`. Los números de QA son optimistas
  para las rutas con mucha base; además `BasicBinder: TRACE` en prod loguea
  valores de parámetros.
- Las conclusiones sobre Hikari aplican a **REST y salas**. La generación con IA
  tiene un patrón distinto: ver la sección de contención más abajo.
