package com.agyadvisor.planning;

import com.fasterxml.jackson.databind.ObjectMapper;
import java.util.concurrent.Executor;
import org.junit.jupiter.api.Test;
import org.springframework.boot.test.context.runner.ApplicationContextRunner;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.scheduling.annotation.ScheduledAnnotationBeanPostProcessor;
import org.springframework.transaction.support.TransactionTemplate;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.*;

class PlanningSchedulingTest {
    private final ApplicationContextRunner context = new ApplicationContextRunner()
            .withUserConfiguration(ReplanningSignals.class, PlanningJobs.class)
            .withBean(WorkspaceRepository.class, () -> mock(WorkspaceRepository.class))
            .withBean(WorkspaceService.class, () -> mock(WorkspaceService.class))
            .withBean(PlanningClient.class, () -> mock(PlanningClient.class))
            .withBean(PlanningApplication.class, () -> mock(PlanningApplication.class))
            .withBean(TransactionTemplate.class, () -> mock(TransactionTemplate.class))
            .withBean(JdbcTemplate.class, () -> mock(JdbcTemplate.class))
            .withBean(ObjectMapper.class, () -> new ObjectMapper())
            .withBean("planningExecutor", Executor.class, () -> Runnable::run);

    @Test
    void verificationModeKeepsInteractiveJobsWithoutStartingScans() {
        context.withPropertyValues("app.planning.scheduled-scans=false").run(app -> {
            assertThat(app).hasSingleBean(PlanningJobs.class)
                    .doesNotHaveBean(ScheduledAnnotationBeanPostProcessor.class)
                    .doesNotHaveBean(ReplanningSignals.class);
            var jdbc = app.getBean(JdbcTemplate.class);
            verify(jdbc).afterPropertiesSet();
            verifyNoMoreInteractions(jdbc);
            verifyNoInteractions(app.getBean(WorkspaceRepository.class));
        });
    }

    @Test
    void newActivityModeUsesOneDatabaseCutoffForAllWorkers() {
        var cutoff = java.time.LocalDateTime.of(2026,12,16,15,0);
        var database = mock(JdbcTemplate.class);
        when(database.queryForObject("SELECT UTC_TIMESTAMP(6)", java.time.LocalDateTime.class)).thenReturn(cutoff);
        context.withBean("clockDatabase", JdbcTemplate.class, () -> database, bean -> bean.setPrimary(true))
                .withPropertyValues("app.planning.new-activity-only=true")
                .run(app -> {
                    var jobs = app.getBean(PlanningJobs.class);
                    assertThat(jobs.scanSince()).isEqualTo(cutoff);
                    var repo = app.getBean(WorkspaceRepository.class);
                    when(repo.hasColumn(anyString(),anyString())).thenReturn(true);
                    when(repo.jdbc()).thenReturn(database);
                    var signals = app.getBean(ReplanningSignals.class);
                    signals.extendHorizons();
                    signals.submitChanges();
                    jobs.recoverQueued();
                    verify(database).queryForObject("SELECT UTC_TIMESTAMP(6)", java.time.LocalDateTime.class);
                    verify(database,atLeastOnce()).queryForList(contains("p.applied_at>=?"),eq(Long.class),eq(cutoff));
                    verify(database,atLeastOnce()).query(contains("i.created_at>=?"),any(org.springframework.jdbc.core.RowMapper.class),eq(cutoff));
                    verify(database,atLeastOnce()).query(contains("created_at>=? AND status='QUEUED'"),any(org.springframework.jdbc.core.RowMapper.class),eq(cutoff));
                    verify(database,atLeastOnce()).update(contains("created_at>=? AND status='RUNNING'"),eq(cutoff),anyLong());
                });
    }

    @Test
    void normalStartupRegistersMonitoringAndPlanningScans() {
        context.run(app -> assertThat(app.getBean(ScheduledAnnotationBeanPostProcessor.class)
                .getScheduledTasks()).hasSize(4));
    }
}

