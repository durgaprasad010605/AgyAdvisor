package com.agyadvisor.account;

import com.fasterxml.jackson.databind.JsonNode;
import jakarta.persistence.*;
import org.hibernate.annotations.JdbcTypeCode;
import org.hibernate.type.SqlTypes;

@Entity
@Table(name = "student_profile_sections",
       uniqueConstraints = @UniqueConstraint(columnNames = {"user_id", "section"}))
public class ProfileSection {
    @Id @GeneratedValue(strategy = GenerationType.IDENTITY)
    Long id;
    @Column(nullable = false) long userId;
    @Enumerated(EnumType.STRING) @JdbcTypeCode(SqlTypes.VARCHAR)
    @Column(nullable = false, length = 20) ProfileData.Section section;
    @JdbcTypeCode(SqlTypes.JSON)
    @Column(nullable = false, columnDefinition = "json") JsonNode data;
    @Version long version;

    protected ProfileSection() {}

    ProfileSection(long userId, ProfileData.Section section) {
        this.userId = userId;
        this.section = section;
    }
}
