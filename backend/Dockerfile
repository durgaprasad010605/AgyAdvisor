FROM maven:3.9-eclipse-temurin-17 AS build
WORKDIR /build
COPY pom.xml .
COPY src ./src
RUN --mount=type=cache,target=/root/.m2 mvn -B -ntp -DskipTests package \
    && cp target/agyadvisor-*.jar /app.jar

FROM eclipse-temurin:17-jre-jammy
RUN apt-get update && apt-get install -y --no-install-recommends curl \
    && rm -rf /var/lib/apt/lists/* \
    && groupadd --gid 10001 app && useradd --uid 10001 --gid app --no-create-home app
WORKDIR /app
COPY --from=build /app.jar ./app.jar
USER 10001:10001
EXPOSE 8080
# Adapt local JDBC URLs in the container while preserving the schema and JDBC options.
ENTRYPOINT ["sh", "-ec", "case \"$DB_URL\" in jdbc:mysql://127.0.0.1[:/]*|jdbc:mysql://localhost[:/]*) HOST_AND_PATH=${DB_URL#jdbc:mysql://}; HOST=${HOST_AND_PATH%%[:/]*}; export DB_URL=jdbc:mysql://host.docker.internal${HOST_AND_PATH#\"$HOST\"};; esac; exec java -jar /app/app.jar"]
