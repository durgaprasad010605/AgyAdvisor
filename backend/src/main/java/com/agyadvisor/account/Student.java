package com.agyadvisor.account;

import jakarta.persistence.*;

@Entity
@Table(name = "users")
public class Student {
    @Id @GeneratedValue(strategy = GenerationType.IDENTITY)
    Long id;
    @Column(nullable = false, length = 120) String name;
    @Column(nullable = false, length = 20) String phone;
    @Column(nullable = false, unique = true, length = 254) String email;
    @Column(nullable = false, unique = true, length = 32) String username;
    @Column(nullable = false, length = 255) String passwordHash;
    @Column(nullable = false) int onboardingStep;
    @Column(nullable = false) boolean onboarded;
    @Version long version;
}
