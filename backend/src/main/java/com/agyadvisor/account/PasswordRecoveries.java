package com.agyadvisor.account;

import org.springframework.data.jpa.repository.JpaRepository;

interface PasswordRecoveries extends JpaRepository<PasswordRecovery, Long> {}
