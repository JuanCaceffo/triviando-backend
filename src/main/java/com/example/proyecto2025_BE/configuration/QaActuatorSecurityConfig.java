package com.example.proyecto2025_BE.configuration;

import org.springframework.boot.actuate.autoconfigure.security.servlet.EndpointRequest;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.context.annotation.Profile;
import org.springframework.core.Ordered;
import org.springframework.core.annotation.Order;
import org.springframework.security.config.annotation.web.builders.HttpSecurity;
import org.springframework.security.config.annotation.web.configurers.AbstractHttpConfigurer;
import org.springframework.security.config.http.SessionCreationPolicy;
import org.springframework.security.web.SecurityFilterChain;

/**
 * Habilita los endpoints de actuator sin JWT únicamente en el perfil {@code qa},
 * para poder recolectar métricas (Hikari, Tomcat, JVM, HTTP) durante las pruebas
 * de carga. En cualquier otro perfil estos endpoints siguen protegidos por
 * {@code WebSecurityConfig}.
 *
 * <p>El puerto del backend en QA se publica solo en {@code 127.0.0.1} del host,
 * de modo que actuator no queda expuesto a la LAN ni a Traefik.</p>
 */
@Configuration
@Profile("qa")
public class QaActuatorSecurityConfig {

    @Bean
    @Order(Ordered.HIGHEST_PRECEDENCE)
    public SecurityFilterChain qaActuatorFilterChain(HttpSecurity http) throws Exception {
        http
                .securityMatcher(EndpointRequest.toAnyEndpoint())
                .csrf(AbstractHttpConfigurer::disable)
                .sessionManagement(session ->
                        session.sessionCreationPolicy(SessionCreationPolicy.STATELESS))
                .authorizeHttpRequests(authorize -> authorize.anyRequest().permitAll());
        return http.build();
    }
}
