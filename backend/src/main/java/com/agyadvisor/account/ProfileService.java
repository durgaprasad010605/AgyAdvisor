package com.agyadvisor.account;

import com.agyadvisor.agent.AdvisorContracts.StudentContext;
import com.agyadvisor.planning.WorkspaceEvents;
import com.fasterxml.jackson.databind.ObjectMapper;
import jakarta.validation.Validator;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;

import java.util.EnumMap;

import static com.agyadvisor.account.ProfileData.*;

@org.springframework.context.annotation.Profile("!ui")
@Service
public class ProfileService {
    private final ProfileSections sections;
    private final AccountService accounts;
    private final ObjectMapper json;
    private final Validator validator;
    private final WorkspaceEvents events;

    ProfileService(ProfileSections sections, AccountService accounts, ObjectMapper json, Validator validator, WorkspaceEvents events) {
        this.sections = sections;
        this.accounts = accounts;
        this.json = json;
        this.validator = validator;
        this.events = events;
    }

    @Transactional(readOnly = true)
    Profile get(long userId) {
        return assemble(accounts.require(userId));
    }

    @Transactional(readOnly = true)
    public StudentContext planningContext(long userId) {
        var profile = get(userId);
        return new StudentContext(profile.academic(), profile.career(), profile.skills(), profile.availability(),
                profile.goals(), profile.settings().timezone());
    }

    @Transactional
    Profile save(long userId, Section section, Object data) {
        var student = accounts.lock(userId);
        if (!student.onboarded && section != Section.SETTINGS && section.ordinal() > student.onboardingStep) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "Complete the earlier onboarding steps first");
        }
        var record = sections.findByUserIdAndSection(userId, section).orElseGet(() -> new ProfileSection(userId, section));
        var next = json.valueToTree(data);
        if (student.onboarded) events.profileChanged(userId, section.name(), record.data, next);
        record.data = next;
        sections.save(record);
        if (!student.onboarded && section != Section.SETTINGS) {
            student.onboardingStep = Math.max(student.onboardingStep, section.ordinal() + 1);
        }
        return assemble(student);
    }

    @Transactional
    Profile finish(long userId) {
        var student = accounts.lock(userId);
        var profile = assemble(student);
        if (student.onboarded) return profile;
        verify(profile.academic(), "Academic background");
        verify(profile.career(), "Career direction");
        verify(profile.skills(), "Current skills");
        verify(profile.availability(), "Study availability");
        verify(profile.goals(), "Goals and preferences");
        student.onboarded = true;
        student.onboardingStep = 5;
        return assemble(student);
    }

    private void verify(Object section, String name) {
        if (section == null || !validator.validate(section).isEmpty()) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "Complete or update " + name + " before initializing your workspace");
        }
    }

    private Profile assemble(Student student) {
        var values = new EnumMap<Section, Object>(Section.class);
        for (var section : sections.findAllByUserId(student.id)) {
            values.put(section.section, json.convertValue(section.data, section.section.dataType));
        }
        return new Profile((Academic) values.get(Section.ACADEMIC), (Career) values.get(Section.CAREER),
                (Skills) values.get(Section.SKILLS), (Availability) values.get(Section.AVAILABILITY),
                (Goals) values.get(Section.GOALS), (Settings) values.getOrDefault(Section.SETTINGS,
                new Settings(Theme.SYSTEM, "Asia/Kolkata")), student.onboardingStep, student.onboarded);
    }
}
