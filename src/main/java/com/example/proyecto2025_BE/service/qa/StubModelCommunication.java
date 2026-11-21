package com.example.proyecto2025_BE.service.qa;

import com.example.proyecto2025_BE.model.Difficulty;
import com.example.proyecto2025_BE.model.LetterOption;
import com.example.proyecto2025_BE.model.dto.llm.Question;
import com.example.proyecto2025_BE.model.dto.llm.QuestionList;
import com.example.proyecto2025_BE.model.dto.llm.QuestionOption;
import com.example.proyecto2025_BE.service.ModelCommunication;

import java.util.List;
import java.util.concurrent.ThreadLocalRandom;
import java.util.concurrent.atomic.AtomicLong;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import java.util.stream.IntStream;

/**
 * Implementación de {@link ModelCommunication} para el perfil {@code qa}.
 *
 * <p>Permite ejecutar pruebas de carga sobre los endpoints que disparan generación
 * (quiz, generación desde archivo y salas) sin llamar a OpenAI: sin costo, sin
 * rate limits y con latencia controlada por {@code api.qa.llm-delay-ms}.</p>
 *
 * <p>Los enunciados incluyen dos tokens aleatorios para que el deduplicador
 * ({@code QuestionDeduplicationService}, Jaccard >= 0.8) no los descarte.</p>
 */
public class StubModelCommunication implements ModelCommunication {

    private static final int QUESTIONS_PER_CALL = 10;
    private static final int MAX_QUESTIONS = 30;
    private static final Pattern QUESTION_COUNT = Pattern.compile("(\\d{1,2})\\s+preguntas",
            Pattern.CASE_INSENSITIVE);
    private static final String EMOJI = "🧪";

    private final long delayMs;
    private final AtomicLong sequence = new AtomicLong();

    public StubModelCommunication(long delayMs) {
        this.delayMs = Math.max(0, delayMs);
    }

    @Override
    public QuestionList generateQuestions(String message) {
        sleepQuietly();
        List<Question> questions = IntStream.range(0, requestedCount(message))
                .mapToObj(index -> buildQuestion())
                .toList();
        return new QuestionList(questions);
    }

    /**
     * Respeta la cantidad que pide el prompter (5 para tópico existente, 10 para
     * tópico nuevo) para no alterar el volumen de escritura respecto de prod.
     */
    private int requestedCount(String message) {
        if (message == null) {
            return QUESTIONS_PER_CALL;
        }
        Matcher matcher = QUESTION_COUNT.matcher(message);
        if (matcher.find()) {
            int requested = Integer.parseInt(matcher.group(1));
            if (requested > 0) {
                return Math.min(requested, MAX_QUESTIONS);
            }
        }
        return QUESTIONS_PER_CALL;
    }

    @Override
    public String generateEmoji(String message) {
        sleepQuietly();
        return EMOJI;
    }

    private Question buildQuestion() {
        long id = sequence.incrementAndGet();
        String first = randomToken();
        String second = randomToken();

        List<QuestionOption> options = List.of(
                new QuestionOption("Opción A " + first, LetterOption.A),
                new QuestionOption("Opción B " + second, LetterOption.B),
                new QuestionOption("Opción C " + first + second, LetterOption.C),
                new QuestionOption("Opción D " + second + first, LetterOption.D));

        return new Question(
                "¿Cuál es la respuesta correcta? Caso " + first + " " + second + " (#" + id + ")",
                options,
                options.get(0),
                Difficulty.MEDIUM,
                "Explicación generada por el stub de QA.");
    }

    private String randomToken() {
        return Long.toString(ThreadLocalRandom.current().nextLong(36L * 36 * 36 * 36 * 36), 36);
    }

    private void sleepQuietly() {
        if (delayMs == 0) {
            return;
        }
        try {
            Thread.sleep(delayMs);
        } catch (InterruptedException interrupted) {
            Thread.currentThread().interrupt();
        }
    }
}
