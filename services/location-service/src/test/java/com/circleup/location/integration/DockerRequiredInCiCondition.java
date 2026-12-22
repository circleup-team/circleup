package com.circleup.location.integration;

import org.junit.jupiter.api.extension.ConditionEvaluationResult;
import org.junit.jupiter.api.extension.ExecutionCondition;
import org.junit.jupiter.api.extension.ExtensionContext;
import org.testcontainers.DockerClientFactory;

/**
 * Ensures Testcontainers integration tests execute in CI ({@code CI=true} or
 * {@code GITHUB_ACTIONS=true}) without ever being silently skipped, while still allowing local
 * developer machines without Docker to skip them cleanly.
 */
final class DockerRequiredInCiCondition implements ExecutionCondition {

    @Override
    public ConditionEvaluationResult evaluateExecutionCondition(ExtensionContext context) {
        boolean runningInCi = isTruthyEnv("CI")
                || isTruthyEnv("GITHUB_ACTIONS")
                || "true".equalsIgnoreCase(System.getProperty("circleup.requireDocker"));

        if (runningInCi) {
            return ConditionEvaluationResult.enabled(
                    "Running in CI: Docker/Testcontainers execution is mandatory and cannot be skipped"
            );
        }

        boolean dockerAvailable;
        try {
            dockerAvailable = DockerClientFactory.instance().isDockerAvailable();
        } catch (RuntimeException | LinkageError ex) {
            dockerAvailable = false;
        }

        if (dockerAvailable) {
            return ConditionEvaluationResult.enabled("Local Docker daemon is available");
        }
        return ConditionEvaluationResult.disabled("Docker is not available locally outside CI");
    }

    private static boolean isTruthyEnv(String name) {
        return "true".equalsIgnoreCase(System.getenv(name));
    }
}
