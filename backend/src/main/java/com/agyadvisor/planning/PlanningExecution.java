package com.agyadvisor.planning;

import org.springframework.context.annotation.*;
import java.util.concurrent.*;

@Configuration
@Profile("!ui")
class PlanningExecution {
    @Bean(destroyMethod="shutdownNow")
    ExecutorService planningExecutor() {
        return new ThreadPoolExecutor(2,2,0,TimeUnit.SECONDS,new ArrayBlockingQueue<>(8));
    }
}
