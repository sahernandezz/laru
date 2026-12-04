/** What a library is for and what a variable means, said for the person who reads a service's sheet. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { libInfo, managedName, registryOf } from '../src/lib/libs.ts';
import { knownPurpose, readValue } from '../src/lib/vars.ts';

test('a library by its coordinates: Spring Boot starters, Quarkus extensions, a group or an npm scope, or nothing', () => {
  assert.equal(libInfo('org.springframework.boot:spring-boot-starter-web')?.name, 'Spring Web');
  assert.deepEqual(libInfo('org.springframework.boot:spring-boot-starter-hateoas'), { name: 'Spring Boot hateoas', what: 'Un módulo de Spring Boot ya configurado.' }, 'a starter Laru does not list keeps its name');
  assert.equal(libInfo('org.springframework.boot:spring-boot-starter')?.name, 'Spring Boot');
  assert.equal(libInfo('io.quarkus:quarkus-hibernate-orm-panache')?.name, 'Hibernate ORM Panache');
  assert.deepEqual(libInfo('io.quarkus:quarkus-grpc'), { name: 'Quarkus grpc', what: 'Una extensión de Quarkus.' });
  assert.equal(libInfo('org.springframework.kafka:spring-kafka')?.name, 'Spring Kafka');
  assert.equal(libInfo('org.flywaydb:flyway-core')?.name, 'Flyway', 'a group Laru knows, whatever its artifact');
  assert.equal(libInfo('@angular/core')?.name, 'Angular', 'an npm scope');
  assert.equal(libInfo('com.acme:shop-model'), undefined, 'what this application needs it for is the stack\'s to say');
  assert.equal(libInfo('left-pad'), undefined);
});

test('where a library is described: its ecosystem\'s registry, else Maven for coordinates and npm for a name', () => {
  assert.deepEqual(registryOf('com.fasterxml.jackson.core:jackson-databind'), { url: 'https://central.sonatype.com/artifact/com.fasterxml.jackson.core/jackson-databind', label: 'Maven Central' });
  assert.deepEqual(registryOf('@nestjs/core'), { url: 'https://www.npmjs.com/package/@nestjs/core', label: 'npm' });
  assert.deepEqual(['pypi', 'go', 'nuget', 'rubygems', 'packagist', 'cargo'].map((e) => registryOf('x', e).label), ['PyPI', 'pkg.go.dev', 'NuGet', 'RubyGems', 'Packagist', 'crates.io']);
  assert.deepEqual(['spring-boot-starter-parent 3.3.1', 'spring-boot-dependencies', 'quarkus-universe-bom', 'quarkus-bom 3.9', 'spring-cloud-dependencies 2023.0.1', 'my-bom'].map(managedName),
    ['Spring Boot 3.3.1', 'Spring Boot', 'Quarkus', 'Quarkus 3.9', 'Spring Cloud 2023.0.1', 'my-bom']);
});

test('a variable: what the framework says it is, what its unit says, or nothing', () => {
  assert.match(knownPurpose('SPRING_PROFILES_ACTIVE')!, /perfiles de Spring/);
  assert.equal(knownPurpose('DB_PASSWORD'), 'La contraseña con la que entra en su base de datos.');
  assert.equal(knownPurpose('QUARKUS_HTTP_PORT'), 'El puerto en el que escucha.');
  assert.equal(knownPurpose('LOGGING_LEVEL_ROOT'), 'Cuánto detalle escriben sus logs.');
  assert.equal(knownPurpose('JWT_EXPIRATION_MS'), 'Cuánto dura antes de caducar.');
  assert.equal(knownPurpose('HTTP_TIMEOUT_SECONDS'), 'Cuánto espera antes de darse por vencido.');
  assert.equal(knownPurpose('JWT_EXPIRATION'), undefined, 'with no unit in its name, a time is not said');
  assert.equal(knownPurpose('SHOP_MODE'), undefined, 'what only this application means is its documentation\'s');
});

test('a value as a person reads it: the unit its name says, and the time spelled out when it is long', () => {
  assert.deepEqual(readValue('JWT_EXPIRATION_MS', '86400000'), { value: '86.400.000 ms', note: '1 d' });
  assert.deepEqual(readValue('CACHE_TTL_SECONDS', '9000'), { value: '9000 s', note: '2 h 30 min' });
  assert.deepEqual(readValue('RETRY_MS', '500'), { value: '500 ms', note: undefined }, 'under a second: nothing to spell');
  assert.deepEqual(readValue('WINDOW_MINUTES', '1'), { value: '1 min', note: undefined }, 'already in its own unit');
  assert.deepEqual(readValue('KEEP_DAYS', '2'), { value: '2 d', note: undefined });
  assert.deepEqual(readValue('JWT_EXPIRATION_MS', '${EXP}'), { value: '${EXP}' }, 'not a number: as written');
  assert.deepEqual(readValue('SHOP_MODE', 'fast'), { value: 'fast' });
});
