FROM maven:3.9.11-eclipse-temurin-21 AS build
WORKDIR /build
COPY pom.xml ./
COPY proto/pom.xml proto/
COPY proto/src proto/src
COPY libs/common/pom.xml libs/common/
COPY libs/common/src libs/common/src
COPY services/auth-service/pom.xml services/auth-service/
COPY services/location-service/pom.xml services/location-service/
COPY services/payment-service/pom.xml services/payment-service/
COPY services/group-service/pom.xml services/group-service/
COPY services/call-service/pom.xml services/call-service/
COPY services/events-service/pom.xml services/events-service/
COPY services/chat-service/pom.xml services/chat-service/
COPY services/events-service/src services/events-service/src
RUN mvn -B -pl services/events-service -am package -DskipTests

FROM eclipse-temurin:21-jre-jammy
RUN apt-get update && apt-get install -y --no-install-recommends curl ca-certificates \
    && rm -rf /var/lib/apt/lists/* \
    && useradd --system --uid 10001 --user-group --no-create-home circleup
WORKDIR /app
COPY --from=build /build/services/events-service/target/events-service-*.jar /app/events.jar
USER 10001:10001
EXPOSE 8084 9084
ENTRYPOINT ["java", "-jar", "/app/events.jar"]
