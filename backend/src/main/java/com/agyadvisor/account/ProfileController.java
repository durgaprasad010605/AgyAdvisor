package com.agyadvisor.account;

import jakarta.validation.Valid;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.web.bind.annotation.*;

import static com.agyadvisor.account.AccountController.id;
import static com.agyadvisor.account.ProfileData.*;

@org.springframework.context.annotation.Profile("!ui")
@RestController
@RequestMapping("/api/me")
class ProfileController {
    private final ProfileService profiles;

    ProfileController(ProfileService profiles) { this.profiles = profiles; }

    @GetMapping({"/profile", "/onboarding"})
    Profile get(@AuthenticationPrincipal Jwt token) { return profiles.get(id(token)); }

    @PutMapping("/academic")
    Profile academic(@AuthenticationPrincipal Jwt token, @Valid @RequestBody Academic input) {
        return profiles.save(id(token), Section.ACADEMIC, input);
    }

    @PutMapping("/career")
    Profile career(@AuthenticationPrincipal Jwt token, @Valid @RequestBody Career input) {
        return profiles.save(id(token), Section.CAREER, input);
    }

    @PutMapping("/skills")
    Profile skills(@AuthenticationPrincipal Jwt token, @Valid @RequestBody Skills input) {
        return profiles.save(id(token), Section.SKILLS, input);
    }

    @PutMapping("/availability")
    Profile availability(@AuthenticationPrincipal Jwt token, @Valid @RequestBody Availability input) {
        return profiles.save(id(token), Section.AVAILABILITY, input);
    }

    @PutMapping("/goals")
    Profile goals(@AuthenticationPrincipal Jwt token, @Valid @RequestBody Goals input) {
        return profiles.save(id(token), Section.GOALS, input);
    }

    @PutMapping("/settings")
    Profile settings(@AuthenticationPrincipal Jwt token, @Valid @RequestBody Settings input) {
        return profiles.save(id(token), Section.SETTINGS, input);
    }

    @PostMapping("/onboarding/complete")
    Profile finish(@AuthenticationPrincipal Jwt token) { return profiles.finish(id(token)); }
}
