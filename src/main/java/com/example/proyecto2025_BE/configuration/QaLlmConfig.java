package com.example.proyecto2025_BE.configuration;

import com.example.proyecto2025_BE.service.DocumentSummarizer;
import com.example.proyecto2025_BE.service.ModelCommunication;
import com.example.proyecto2025_BE.service.qa.StubDocumentSummarizer;
import com.example.proyecto2025_BE.service.qa.StubModelCommunication;
import jakarta.annotation.PostConstruct;
import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.context.annotation.Primary;
import org.springframework.context.annotation.Profile;

/**
 * Sustituye los beans de IA por stubs deterministas cuando el perfil activo es
 * {@code qa}. Ver {@link LLMConfig}, que queda deshabilitado en ese perfil.
 *
 * <p>Objetivo: poder correr pruebas de carga sobre la generación de preguntas y
 * salas sin depender de OpenAI (costo, latencia y rate limits).</p>
 *
 * <p>Guardas: además del perfil, exige {@code api.qa.allow-stubs=true}. Así, si
 * alguien activa {@code qa} por error en producción, el arranque falla en vez de
 * servir preguntas falsas en silencio.</p>
 */
@Slf4j
@Configuration
@Profile("qa")
public class QaLlmConfig {

    @Value("${api.qa.llm-delay-ms:0}")
    private long llmDelayMs;

    @Value("${api.qa.allow-stubs:false}")
    private boolean allowStubs;

    @PostConstruct
    void requireExplicitOptIn() {
        if (!allowStubs) {
            throw new IllegalStateException(
                    "El perfil qa reemplaza la IA por stubs. Requiere api.qa.allow-stubs=true "
                            + "(QA_STUBS_ENABLED=true) de forma explícita. "
                            + "Si esto es producción, cambiá el perfil a prod.");
        }
        log.warn("Perfil qa activo con STUBS DE IA: las preguntas son sintéticas. No usar en producción.");
    }

    @Bean
    @Primary
    public ModelCommunication modelCommunication() {
        return new StubModelCommunication(llmDelayMs);
    }

    @Bean
    @Primary
    public DocumentSummarizer documentSummarizer() {
        return new StubDocumentSummarizer();
    }
}
