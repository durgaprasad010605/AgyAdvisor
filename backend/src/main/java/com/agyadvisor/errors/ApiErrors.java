package com.agyadvisor.errors;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.dao.DataAccessResourceFailureException;
import org.springframework.dao.OptimisticLockingFailureException;
import org.springframework.http.*;
import org.springframework.http.converter.HttpMessageNotReadableException;
import org.springframework.web.bind.MethodArgumentNotValidException;
import org.springframework.web.bind.MissingServletRequestParameterException;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.method.annotation.MethodArgumentTypeMismatchException;
import org.springframework.web.server.ResponseStatusException;

import java.sql.SQLException;
import java.util.LinkedHashMap;
import java.util.Map;

@RestControllerAdvice
class ApiErrors {
    private static final Logger LOG = LoggerFactory.getLogger(ApiErrors.class);

    record ErrorBody(String message, Map<String, String> fields) {}

    @ExceptionHandler(MethodArgumentNotValidException.class)
    ResponseEntity<ErrorBody> invalid(MethodArgumentNotValidException exception) {
        Map<String, String> fields = new LinkedHashMap<>();
        exception.getBindingResult().getFieldErrors().forEach(error -> fields.putIfAbsent(error.getField(), error.getDefaultMessage()));
        return ResponseEntity.badRequest().body(new ErrorBody("Check the highlighted fields", fields));
    }

    @ExceptionHandler({HttpMessageNotReadableException.class, MissingServletRequestParameterException.class,
            MethodArgumentTypeMismatchException.class})
    ResponseEntity<ErrorBody> unreadable() {
        return ResponseEntity.badRequest().body(new ErrorBody("The request contains invalid or missing values", Map.of()));
    }

    @ExceptionHandler(ResponseStatusException.class)
    ResponseEntity<ErrorBody> status(ResponseStatusException exception) {
        return ResponseEntity.status(exception.getStatusCode()).body(new ErrorBody(exception.getReason(), Map.of()));
    }

    @ExceptionHandler(OptimisticLockingFailureException.class)
    ResponseEntity<ErrorBody> conflict() {
        return ResponseEntity.status(HttpStatus.CONFLICT).body(new ErrorBody("This record changed. Refresh and try again.", Map.of()));
    }

    @ExceptionHandler(RuntimeException.class)
    ResponseEntity<ErrorBody> failure(RuntimeException exception) {
        SQLException sql = null;
        for (Throwable cause = exception; cause != null; cause = cause.getCause()) {
            if (cause instanceof SQLException databaseError) {
                sql = databaseError;
                break;
            }
        }
        if (sql != null && sql.getErrorCode() == 1062) {
            return ResponseEntity.status(HttpStatus.CONFLICT)
                    .body(new ErrorBody("This information is already in use. Check your details and try again.", Map.of()));
        }
        String state = sql == null ? null : sql.getSQLState();
        LOG.error("API failure type={} cause={} sqlState={} databaseCode={} location={}",
                exception.getClass().getSimpleName(),
                exception.getCause() == null ? null : exception.getCause().getClass().getSimpleName(),
                state, sql == null ? null : sql.getErrorCode(),
                exception.getStackTrace().length == 0 ? null : exception.getStackTrace()[0]);
        if (exception instanceof DataAccessResourceFailureException || (state != null && state.startsWith("08"))) {
            return ResponseEntity.status(HttpStatus.SERVICE_UNAVAILABLE)
                    .body(new ErrorBody("The database is temporarily unavailable. Try again shortly.", Map.of()));
        }
        return ResponseEntity.internalServerError()
                .body(new ErrorBody("AgyAdvisor encountered an unexpected error. Try again.", Map.of()));
    }
}
