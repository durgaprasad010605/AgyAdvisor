package com.agyadvisor.planning;

import com.fasterxml.jackson.annotation.JsonInclude;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.context.annotation.Profile;
import org.springframework.stereotype.Component;
import org.springframework.web.server.ResponseStatusException;

import java.io.IOException;
import java.net.URI;
import java.net.http.*;
import java.time.Duration;
import java.util.UUID;
import java.util.Set;
import static org.springframework.http.HttpStatus.*;

@Component
@Profile("!ui")
class PlanningClient {
    private static final org.slf4j.Logger LOG = org.slf4j.LoggerFactory.getLogger(PlanningClient.class);
    enum Kind {
        CAREER_ROADMAP("roadmaps/generate"), STUDY_PLAN("study-plans/generate"),
        REPLAN("replans/generate"), ADVICE("advisor/recommendations"),
        JOURNEY("journeys/generate"), INTERPRET("constraints/interpret");
        final String path;
        Kind(String path) { this.path = path; }
    }
    @JsonInclude(JsonInclude.Include.NON_NULL)
    record Payload(UUID requestId, int contractVersion, WorkspaceData.PlanningContext context,
                   JsonNode parameters, JsonNode proposal) {}
    private final ObjectMapper json;
    private final HttpClient http;
    private final URI base;
    private final String token;
    private final Duration timeout;

    PlanningClient(ObjectMapper json, @Value("${app.ai.url}") String url, @Value("${app.ai.token}") String token,
                   @Value("${app.ai.connect-seconds}") int connect, @Value("${app.ai.read-seconds}") int read) {
        this.json = json;
        base = URI.create(url);
        boolean local=Set.of("localhost","127.0.0.1","[::1]").contains(base.getHost());
        if(base.getUserInfo()!=null || !("https".equals(base.getScheme()) || local && "http".equals(base.getScheme())))
            throw new IllegalArgumentException("AI service URL requires HTTPS or loopback HTTP");
        this.token = token;
        timeout = Duration.ofSeconds(read);
        http = HttpClient.newBuilder().version(HttpClient.Version.HTTP_1_1).connectTimeout(Duration.ofSeconds(connect)).build();
    }

    JsonNode extract(UUID key, byte[] pdf, boolean assist) throws IOException, InterruptedException {
        var request=HttpRequest.newBuilder(base.resolve("/internal/v1/syllabus/"+key+"?assist="+assist))
            .header("Authorization","Bearer "+token).header("Content-Type","application/pdf")
            .timeout(Duration.ofSeconds(135)).POST(HttpRequest.BodyPublishers.ofByteArray(pdf)).build();
        var response=http.send(request,HttpResponse.BodyHandlers.ofByteArray());
        var result=json.readTree(response.body());
        if(response.statusCode()!=200) throw new ResponseStatusException(BAD_GATEWAY,
                result.path("message").asText("PDF extraction failed. Try a smaller document."));
        return result;
    }

    boolean available() {
        if(token.length()<32) return false;
        var request=HttpRequest.newBuilder(base.resolve("/ready")).timeout(Duration.ofSeconds(3)).GET().build();
        for(int attempt=0; attempt<2; attempt++) {
            try {
                var response=http.send(request,HttpResponse.BodyHandlers.ofString());
                return response.statusCode()==200 && json.readTree(response.body()).path("deterministicVerification").asBoolean();
            } catch(InterruptedException e) { Thread.currentThread().interrupt(); return false; }
            catch(IOException ignored) { /* Retry the read-only readiness probe once. */ }
        }
        return false;
    }

    String stage(UUID key,boolean cancel) {
        try {
            var request=HttpRequest.newBuilder(base.resolve("/internal/v1/jobs/"+key))
                    .timeout(Duration.ofMillis(800)).header("Authorization","Bearer "+token)
                    .method(cancel?"DELETE":"GET",HttpRequest.BodyPublishers.noBody()).build();
            var response=http.send(request,HttpResponse.BodyHandlers.ofString());
            if(response.statusCode()==200) return json.readTree(response.body()).path("stage").asText(null);
        } catch (InterruptedException e) { Thread.currentThread().interrupt(); }
        catch (IOException ignored) { /* Durable state remains authoritative. */ }
        return null;
    }

    long requestTimeoutSeconds() { return timeout.toSeconds(); }

    JsonNode call(String path, Payload body) {
        if (token.length() < 32) throw new ResponseStatusException(SERVICE_UNAVAILABLE, "Configure AI_SERVICE_TOKEN for both services.");
        try {
            var request = HttpRequest.newBuilder(base.resolve("/internal/v1/" + path)).timeout(timeout)
                    .header("Content-Type","application/json").header("Authorization","Bearer " + token)
                    .header("X-Request-ID",body.requestId().toString())
                    .POST(HttpRequest.BodyPublishers.ofByteArray(json.writeValueAsBytes(body))).build();
            var response = http.send(request, HttpResponse.BodyHandlers.ofString());
            var result = json.readTree(response.body());
            if (response.statusCode() != 200) {
                String code = result.path("code").asText("service_error").replaceAll("[^a-z_]","");
                LOG.warn("Planning request {} failed, service HTTP {}, category {}", body.requestId(), response.statusCode(), code);
                throw new ResponseStatusException(BAD_GATEWAY, switch(code) {
                        case "solver_timeout" -> "Schedule search timed out. Try a shorter date range.";
                        case "roadmap_capacity" -> "Extend the career target or increase your weekly career time.";
                        case "provider_not_configured" -> "Configure an AI provider and model to generate plans.";
                        case "provider_authentication_failed" -> "The AI provider rejected its configured credentials.";
                        case "provider_access_denied" -> "AI provider denied access. Check the project and model permissions.";
                        case "provider_overloaded" -> "High demand for this model. Try later or switch models.";
                        case "provider_server_error" -> "AI provider returned a server error. Try again later.";
                        case "provider_model_unavailable" -> "The configured AI provider model is unavailable.";
                        case "provider_unreachable" -> "AI provider could not be reached. Check the server connection.";
                        case "provider_rate_limited" -> "AI provider rate limit reached. Try again later.";
                        case "provider_quota" -> "AI provider quota exhausted. Check project limits.";
                        case "provider_key_missing" -> "The AI provider key is missing.";
                        case "provider_unavailable" -> "AI provider is temporarily unavailable. Try again later.";
                        case "provider_schema_rejected" -> "AI provider rejected the structured response schema.";
                        case "provider_output_limit" -> "AI provider reached the output limit before completing the plan.";
                        case "provider_request_rejected" -> "AI provider rejected the model or request format.";
                        case "unexpected_failure" -> "The planning service encountered an internal error.";
                        case "service_busy" -> "Planning is busy. Try again shortly.";
                        case "provider_timeout" -> "AI provider did not respond before the request deadline.";
                        case "workflow_timeout" -> "Planning exceeded the overall workflow deadline.";
                        case "invalid_provider_response" -> "The provider returned an invalid response. Try again.";
                        case "unauthorized" -> "The planning services have different authentication settings.";
                        default -> "Planning failed ("+code+").";
                    });
            }
            if (!body.requestId().toString().equals(result.path("requestId").asText()) || !result.hasNonNull("outcome"))
                throw new ResponseStatusException(BAD_GATEWAY,"Invalid AI service response");
            return result;
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            throw new ResponseStatusException(SERVICE_UNAVAILABLE,"Planning was interrupted");
        } catch (HttpTimeoutException e) {
            throw new ResponseStatusException(SERVICE_UNAVAILABLE,"Python planning service timed out.");
        } catch (com.fasterxml.jackson.core.JsonProcessingException e) {
            throw new ResponseStatusException(BAD_GATEWAY,"Python planning service returned malformed JSON.");
        } catch (IOException e) {
            throw new ResponseStatusException(SERVICE_UNAVAILABLE,"Python planning service unavailable. Check the local connection.");
        }
    }
}
