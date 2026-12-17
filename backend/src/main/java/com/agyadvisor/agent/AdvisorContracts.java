package com.agyadvisor.agent;

import com.agyadvisor.account.ProfileData.*;
import java.util.List;
import java.util.Map;

public final class AdvisorContracts {
    private AdvisorContracts() {}

    public record Message(String role, String content) {}
    public record StudentContext(Academic academic, Career career, Skills skills, Availability availability,
                                 Goals goals, String timezone) {}
    public record ActionProposal(String operation, Map<String, String> arguments, String explanation) {}
    public record AdvisorResult(String text, List<ActionProposal> proposals) {}

    public interface LanguageModel {
        AdvisorResult advise(List<Message> conversation, StudentContext context);
    }

    public interface AgentOrchestrator {
        AdvisorResult advise(long authenticatedStudentId, List<Message> conversation);
    }
}
