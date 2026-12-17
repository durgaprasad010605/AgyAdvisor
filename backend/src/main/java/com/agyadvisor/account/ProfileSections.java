package com.agyadvisor.account;

import org.springframework.data.jpa.repository.JpaRepository;
import java.util.List;
import java.util.Optional;

interface ProfileSections extends JpaRepository<ProfileSection, Long> {
    List<ProfileSection> findAllByUserId(long userId);
    Optional<ProfileSection> findByUserIdAndSection(long userId, ProfileData.Section section);
}
