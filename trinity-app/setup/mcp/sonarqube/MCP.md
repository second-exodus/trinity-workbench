---
name: "SonarQube"
description: "Read findings, quality gates and metrics from SonarQube."
kind: "program"
command: "docker run -i --rm -e SONARQUBE_TOKEN -e SONARQUBE_URL mcp/sonarqube"
env: {"SONARQUBE_TOKEN":"Token from SonarQube (My Account › Security)","SONARQUBE_URL":"Address of the SonarQube server"}
for: "team"
---

Use this server for code quality, findings or quality gates. Needs Docker.
