package com.example.proyecto2025_BE.service.qa;

import com.example.proyecto2025_BE.service.DocumentSummarizer;

/**
 * Resumidor determinista para el perfil {@code qa}. Devuelve el texto recibido
 * (recortado) para que el flujo map-reduce de documentos siga siendo ejercitado
 * sin llamar a OpenAI.
 */
public class StubDocumentSummarizer implements DocumentSummarizer {

    private static final int MAX_SUMMARY_CHARS = 2000;

    @Override
    public String summarizeFragment(String fragment) {
        return truncate(fragment);
    }

    @Override
    public String reduceSummaries(String summaries) {
        return truncate(summaries);
    }

    private String truncate(String text) {
        if (text == null) {
            return "";
        }
        String trimmed = text.trim();
        return trimmed.length() > MAX_SUMMARY_CHARS
                ? trimmed.substring(0, MAX_SUMMARY_CHARS)
                : trimmed;
    }
}
