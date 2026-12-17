package com.agyadvisor.account;

import jakarta.validation.Validation;
import org.junit.jupiter.api.Test;
import java.time.DayOfWeek;
import java.util.List;
import java.util.Map;
import static org.junit.jupiter.api.Assertions.*;

class ProfileValidationTest {
    @Test
    void primaryGoalMustBeSelected() {
        try (var factory = Validation.buildDefaultValidatorFactory()) {
            var validator = factory.getValidator();
            assertTrue(validator.validate(new ProfileData.Career(List.of("Java"), "Java", null, null, null, null)).isEmpty());
            assertFalse(validator.validate(new ProfileData.Career(List.of("Java"), "Python", null, null, null, null)).isEmpty());
        }
    }

    @Test
    void studySessionsMustFitAvailableDays() {
        try (var factory = Validation.buildDefaultValidatorFactory()) {
            var validator = factory.getValidator();
            var days = Map.of(DayOfWeek.MONDAY, 20, DayOfWeek.TUESDAY, 60);
            assertFalse(validator.validate(new ProfileData.Availability(days, ProfileData.StudyTime.MORNING, 30, 50, null, null, null)).isEmpty());
            assertTrue(validator.validate(new ProfileData.Availability(days, ProfileData.StudyTime.MORNING, 20, 50, null, null, null)).isEmpty());
            var overlap = List.of(new ProfileData.StudyWindow(600, 660), new ProfileData.StudyWindow(630, 690));
            var adjacent = List.of(new ProfileData.StudyWindow(600, 660), new ProfileData.StudyWindow(660, 690));
            assertFalse(validator.validate(new ProfileData.Availability(days, ProfileData.StudyTime.MORNING, 20, 50, 5, null, Map.of(DayOfWeek.MONDAY, overlap))).isEmpty());
            assertTrue(validator.validate(new ProfileData.Availability(days, ProfileData.StudyTime.MORNING, 20, 50, 5, null, Map.of(DayOfWeek.MONDAY, adjacent))).isEmpty());
        }
    }
}
