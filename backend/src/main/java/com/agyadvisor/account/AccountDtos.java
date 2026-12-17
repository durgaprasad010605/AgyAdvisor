package com.agyadvisor.account;

import jakarta.validation.constraints.*;

final class AccountDtos {
    private AccountDtos() {}

    record Registration(@NotBlank @Size(max = 120) String name,
            @NotBlank @Pattern(regexp = "\\+?[1-9][0-9]{7,14}") String phone,
            @NotBlank @Email @Size(max = 254) String email,
            @NotBlank @Pattern(regexp = "[A-Za-z0-9_]{3,32}") String username,
            @NotBlank @Size(max = 256) String password,
            @NotBlank @Size(max = 256) String confirmPassword) {}

    record Login(@NotBlank @Size(max = 254) String identifier,
            @NotBlank @Size(max = 256) String password) {}

    record Personal(@NotBlank @Size(max = 120) String name,
            @NotBlank @Pattern(regexp = "\\+?[1-9][0-9]{7,14}") String phone,
            @NotBlank @Email @Size(max = 254) String email,
            @NotBlank @Pattern(regexp = "[A-Za-z0-9_]{3,32}") String username) {}

    record PasswordChange(@NotBlank @Size(max = 256) String currentPassword,
            @NotBlank @Size(max = 256) String password,
            @NotBlank @Size(max = 256) String confirmPassword) {}

    record User(String name, String phone, String email, String username, int step, boolean onboarded) {}
    record Csrf(String token) {}
}
