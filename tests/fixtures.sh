#!/usr/bin/env bash
# Creates sample projects to test the detector and the installer.
#   tests/fixtures.sh <target-dir>
set -euo pipefail
S="${1:?usage: tests/fixtures.sh <dir>}"
rm -rf "$S"; mkdir -p "$S"
gi() { git -C "$1" init -q -b "${2:-main}" && git -C "$1" add -A && git -C "$1" -c user.email=t@t -c user.name=t commit -qm init; }

# --- monorepo with backend and frontend in their own git repos (separate backend and frontend)
#     docs with the pt-BR names older projects use (ambiente, arquitetura, padroes)
P="$S/monorepo-nested-git"; mkdir -p "$P/backend/src" "$P/backend/test/unit" "$P/backend/docs" "$P/frontend/src" "$P/docs/resumos" "$P/openspec/changes"
printf '# Atlas\nWorkspace.\n' > "$P/CLAUDE.md"
printf '# Atlas\n\nPlanning platform with a NestJS backend and a React frontend.\n' > "$P/README.md"
echo "# ambiente" > "$P/docs/ambiente.md"; echo "# plano" > "$P/docs/resumos/plano-desenvolvimento-backend.md"; echo "# arq" > "$P/docs/arquitetura.md"
echo "# padroes" > "$P/backend/docs/padroes.md"; echo "# agents" > "$P/backend/AGENTS.md"
cat > "$P/backend/package.json" <<'EOF'
{
  "name": "atlas-backend",
  "description": "Atlas API",
  "packageManager": "pnpm@9.0.0",
  "scripts": {
    "build": "nest build",
    "lint": "eslint .",
    "test": "jest",
    "test:e2e": "jest --config test/jest-e2e.json",
    "start:dev": "nest start --watch"
  },
  "dependencies": { "@nestjs/core": "^12", "@nestjs/platform-express": "^12", "@prisma/client": "^7", "pg": "^8" },
  "devDependencies": { "jest": "^30", "supertest": "^7", "typescript": "^5", "prettier": "^3", "prisma": "^7" }
}
EOF
touch "$P/backend/pnpm-lock.yaml" "$P/backend/tsconfig.json"
printf 'lint:\n\tpnpm lint\nformat-check:\n\tpnpm prettier --check .\ntest:\n\tpnpm jest\ntest-e2e:\n\tdocker/e2e.sh\nbuild-app:\n\tpnpm build\nup:\n\tdocker compose up -d\n.PHONY: lint test\n' > "$P/backend/Makefile"
echo "services: { db: { image: postgres:16 } }" > "$P/backend/docker-compose.yml"
cat > "$P/frontend/package.json" <<'EOF'
{
  "name": "atlas-frontend",
  "scripts": {
    "dev": "vite",
    "build": "vite build",
    "lint": "eslint .",
    "typecheck": "tsc --noEmit",
    "test": "vitest run",
    "e2e": "playwright test"
  },
  "dependencies": { "react": "^19", "@tanstack/react-start": "^1", "@tanstack/react-query": "^5", "zustand": "^5", "zod": "^3", "tailwindcss": "^4" },
  "devDependencies": { "vite": "^6", "vitest": "^3", "@playwright/test": "^1", "typescript": "^5" }
}
EOF
touch "$P/frontend/bun.lock" "$P/frontend/tsconfig.json"; echo "# fe agents" > "$P/frontend/AGENTS.md"
gi "$P/backend"; git -C "$P/backend" checkout -q -b v2
gi "$P/frontend"; git -C "$P/frontend" checkout -q -b integration
gi "$P"

# --- FastAPI, single package, no frontend
P="$S/fastapi-single"; mkdir -p "$P/app" "$P/tests" "$P/.github/workflows"
cat > "$P/pyproject.toml" <<'EOF'
[project]
name = "billing-api"
description = "Billing service"
dependencies = ["fastapi>=0.115", "sqlalchemy>=2", "asyncpg"]
[dependency-groups]
dev = ["pytest", "ruff", "mypy"]
EOF
touch "$P/uv.lock" "$P/.github/workflows/ci.yml"
printf '# billing-api\n![badge](x)\n\nBilling service in FastAPI.\n' > "$P/README.md"
gi "$P"

# --- Laravel + Inertia/React in the same package (fullstack), branch develop
P="$S/laravel-inertia"; mkdir -p "$P/app" "$P/tests" "$P/resources/js"
cat > "$P/composer.json" <<'EOF'
{
    "name": "acme/crm",
    "description": "Internal CRM",
    "require": { "laravel/framework": "^12.0", "inertiajs/inertia-laravel": "^2" },
    "require-dev": { "phpunit/phpunit": "^11", "laravel/pint": "^1", "larastan/larastan": "^3" }
}
EOF
echo '{ "private": true, "scripts": { "dev": "vite", "build": "vite build", "lint": "eslint resources/js" }, "devDependencies": { "vite": "^6", "react": "^19", "@inertiajs/react": "^2", "typescript": "^5", "tailwindcss": "^4" } }' > "$P/package.json"
touch "$P/package-lock.json" "$P/tsconfig.json"
echo "services: {app: {build: .}}" > "$P/docker-compose.yml"; echo "FROM php" > "$P/Dockerfile"
gi "$P" master; git -C "$P" checkout -q -b develop

# --- Next.js (meta-framework alone = backend + frontend), no git
P="$S/next-app"; mkdir -p "$P/src/app"
echo '{ "name": "@acme/site", "scripts": { "dev": "next dev", "build": "next build", "lint": "next lint", "test": "vitest" }, "dependencies": { "next": "15", "react": "19", "drizzle-orm": "^0.4", "better-sqlite3": "^11" }, "devDependencies": { "vitest": "^3", "typescript": "^5" } }' > "$P/package.json"
touch "$P/yarn.lock" "$P/tsconfig.json"

# --- Go + Makefile at the root, no git; docs with the English names
P="$S/go-api"; mkdir -p "$P/internal" "$P/cmd/api" "$P/docs"
echo "# standards" > "$P/docs/standards.md"; echo "# environment" > "$P/docs/environment.md"; echo "# architecture" > "$P/docs/architecture.md"
printf 'module github.com/acme/orders\n\ngo 1.23\n\nrequire (\n\tgithub.com/go-chi/chi/v5 v5.0.0\n\tgithub.com/jackc/pgx/v5 v5.0.0\n)\n' > "$P/go.mod"
printf 'lint:\n\tgolangci-lint run\ntest:\n\tgo test ./...\nbuild:\n\tgo build ./cmd/api\n' > "$P/Makefile"
touch "$P/.golangci.yml"

# --- pnpm workspace: apps/api (Hono) + apps/web (Vue) + packages/shared
P="$S/pnpm-ws"; mkdir -p "$P/apps/api/src" "$P/apps/web/src" "$P/packages/shared"
echo '{ "name": "ws", "private": true, "workspaces": ["apps/*", "packages/*"] }' > "$P/package.json"
echo 'packages: ["apps/*"]' > "$P/pnpm-workspace.yaml"; touch "$P/pnpm-lock.yaml"
echo '{ "name": "api", "scripts": {"build":"tsc","test":"vitest run","lint":"eslint ."}, "dependencies": {"hono":"^4","drizzle-orm":"^0.4","pg":"^8"}, "devDependencies": {"vitest":"^3","typescript":"^5"} }' > "$P/apps/api/package.json"
echo '{ "name": "web", "scripts": {"build":"vite build","lint":"eslint .","typecheck":"tsc -b"}, "dependencies": {"vue":"^3","pinia":"^2"}, "devDependencies": {"vite":"^6","typescript":"^5"} }' > "$P/apps/web/package.json"
echo '{ "name": "shared" }' > "$P/packages/shared/package.json"

# --- Spring Boot on Maven: Java backend only (PostgreSQL, Kafka, Flyway, Testcontainers, Failsafe);
#     jackson-module-kotlin is there to prove a dependency name does not make the project Kotlin
P="$S/spring-maven"; mkdir -p "$P/src/main/java/com/acme/orders" "$P/src/test/java/com/acme/orders" "$P/src/main/resources/db/migration"
cat > "$P/pom.xml" <<'EOF'
<project>
  <parent><groupId>org.springframework.boot</groupId><artifactId>spring-boot-starter-parent</artifactId><version>3.4.0</version></parent>
  <artifactId>orders</artifactId>
  <dependencies>
    <dependency><groupId>org.springframework.boot</groupId><artifactId>spring-boot-starter-web</artifactId></dependency>
    <dependency><groupId>org.springframework.boot</groupId><artifactId>spring-boot-starter-data-jpa</artifactId></dependency>
    <dependency><groupId>org.springframework.kafka</groupId><artifactId>spring-kafka</artifactId></dependency>
    <dependency><groupId>org.postgresql</groupId><artifactId>postgresql</artifactId><scope>runtime</scope></dependency>
    <dependency><groupId>org.flywaydb</groupId><artifactId>flyway-core</artifactId></dependency>
    <dependency><groupId>com.fasterxml.jackson.module</groupId><artifactId>jackson-module-kotlin</artifactId></dependency>
    <dependency><groupId>org.testcontainers</groupId><artifactId>postgresql</artifactId><scope>test</scope></dependency>
  </dependencies>
  <build><plugins>
    <plugin><groupId>org.apache.maven.plugins</groupId><artifactId>maven-failsafe-plugin</artifactId></plugin>
    <plugin><groupId>org.apache.maven.plugins</groupId><artifactId>maven-checkstyle-plugin</artifactId></plugin>
    <plugin><groupId>com.diffplug.spotless</groupId><artifactId>spotless-maven-plugin</artifactId></plugin>
  </plugins></build>
</project>
EOF
printf '#!/bin/sh\n' > "$P/mvnw"; chmod +x "$P/mvnw"
printf '# orders\n\nOrder service.\n' > "$P/README.md"
gi "$P"

# --- Gradle Kotlin DSL with Java sources: the build file's extension is not the language;
#     dependencies through the version catalog, an integrationTest suite, Liquibase
P="$S/gradle-kts-java"; mkdir -p "$P/src/main/java/com/acme" "$P/src/integrationTest/java" "$P/gradle"
cat > "$P/build.gradle.kts" <<'EOF'
plugins {
    java
    checkstyle
    id("org.springframework.boot") version "3.4.0"
    id("com.diffplug.spotless") version "7.0.0"
}
dependencies {
    implementation(libs.spring.boot.starter.web)
    implementation(libs.spring.kafka)
    implementation(libs.liquibase.core)
    runtimeOnly(libs.postgresql)
}
testing { suites { val integrationTest by registering(JvmTestSuite::class) } }
EOF
cat > "$P/gradle/libs.versions.toml" <<'EOF'
[libraries]
spring-boot-starter-web = { module = "org.springframework.boot:spring-boot-starter-web" }
spring-kafka = { module = "org.springframework.kafka:spring-kafka" }
liquibase-core = { module = "org.liquibase:liquibase-core" }
postgresql = { module = "org.postgresql:postgresql" }
EOF
printf '#!/bin/sh\n' > "$P/gradlew"; chmod +x "$P/gradlew"

# --- Ktor in Kotlin, no wrapper, ktlint and detekt
P="$S/ktor-kotlin"; mkdir -p "$P/src/main/kotlin"
cat > "$P/build.gradle.kts" <<'EOF'
plugins {
    kotlin("jvm") version "2.1.0"
    id("io.ktor.plugin") version "3.0.0"
    id("org.jlleitschuh.gradle.ktlint") version "12.1.0"
    id("io.gitlab.arturbosch.detekt") version "1.23.7"
}
dependencies { implementation("io.ktor:ktor-server-core") }
EOF

# --- Gradle multi-project: the wrapper is at the root, the service two folders below
P="$S/gradle-multi"; mkdir -p "$P/services/orders/src/main/java"
echo 'include("services:orders")' > "$P/settings.gradle.kts"
printf '#!/bin/sh\n' > "$P/gradlew"; chmod +x "$P/gradlew"
cat > "$P/services/orders/build.gradle" <<'EOF'
plugins { id 'java'; id 'org.springframework.boot' version '3.4.0' }
dependencies {
    implementation 'org.springframework.boot:spring-boot-starter-web'
    implementation 'org.springframework.boot:spring-boot-starter-jdbc'
    runtimeOnly 'com.mysql:mysql-connector-j'
}
EOF

# --- Node with the three test levels as separate scripts
P="$S/node-tiers"; mkdir -p "$P/src"
echo '{ "name": "tiers", "scripts": { "test": "jest", "test:integration": "jest -c jest.int.json", "test:e2e": "jest -c jest.e2e.json" }, "dependencies": { "express": "^5" }, "devDependencies": { "jest": "^30" } }' > "$P/package.json"
touch "$P/package-lock.json"

# --- TypeScript full stack: NestJS (Prisma on PostgreSQL by the schema alone, Kafka) + Next.js App Router
P="$S/nest-next"; mkdir -p "$P/apps/api/src" "$P/apps/api/prisma" "$P/apps/api/test" "$P/apps/web/src/app" "$P/apps/web/e2e"
echo '{ "name": "shop", "private": true, "packageManager": "pnpm@9.0.0" }' > "$P/package.json"
echo 'packages: ["apps/*"]' > "$P/pnpm-workspace.yaml"; touch "$P/pnpm-lock.yaml"
cat > "$P/apps/api/package.json" <<'EOF'
{
  "name": "api",
  "scripts": { "build": "nest build", "lint": "eslint .", "test": "jest", "test:integration": "jest -c test/jest-int.json", "test:e2e": "jest -c test/jest-e2e.json", "start:dev": "nest start --watch" },
  "dependencies": { "@nestjs/core": "^11", "@nestjs/platform-fastify": "^11", "@prisma/client": "^6", "kafkajs": "^2" },
  "devDependencies": { "jest": "^30", "supertest": "^7", "testcontainers": "^10", "typescript": "^5", "prisma": "^6" }
}
EOF
printf 'generator client {\n  provider = "prisma-client-js"\n}\n\ndatasource db {\n  provider = "postgresql"\n  url      = env("DATABASE_URL")\n}\n' > "$P/apps/api/prisma/schema.prisma"
touch "$P/apps/api/tsconfig.json"
cat > "$P/apps/web/package.json" <<'EOF'
{
  "name": "web",
  "scripts": { "dev": "next dev", "build": "next build", "lint": "next lint", "typecheck": "tsc --noEmit", "test": "vitest run", "e2e": "playwright test" },
  "dependencies": { "next": "^15", "react": "^19", "@tanstack/react-query": "^5", "zod": "^3" },
  "devDependencies": { "vitest": "^3", "@testing-library/react": "^16", "msw": "^2", "@playwright/test": "^1", "typescript": "^5" }
}
EOF
touch "$P/apps/web/tsconfig.json"
gi "$P"

# --- empty folder (nothing recognized)
mkdir -p "$S/empty"
