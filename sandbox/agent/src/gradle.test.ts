import { describe, expect, it } from "vitest";

import { gradleFile, mayFollow } from "./gradle.js";

describe("the file a room asks for", () => {
  it("is one of Gradle's releases, or its checksum", () => {
    for (const file of ["gradle-9.6.0-bin.zip", "gradle-8.14-all.zip", "gradle-9.0.0-rc-1-bin.zip", "gradle-9.0-milestone-10-bin.zip", "gradle-9.6.0-bin.zip.sha256"]) expect(gradleFile(`/gradle/${file}`), file).toBe(file);
  });

  it("isn't anything else, whatever it's dressed as", () => {
    for (const path of ["/", "/gradle/", "/gradle/gradle-9.6.0-src.zip", "/gradle/gradle-9.6.0-bin.zip?x=1", "/gradle/../gradle-9.6.0-bin.zip", "/gradle/gradle-9.6.0-bin.zip/../../x", "/gradle/gradle-9%2e6.0-bin.zip", "/gradle/gradle-9.6.0-bin.zip\n", "http://services.gradle.org/distributions/gradle-9.6.0-bin.zip", "/gradle/gradle-9.6.0-bin.zip.exe", "/gradle/gradle--bin.zip"]) {
      expect(gradleFile(path), path).toBeNull();
    }
  });
});

describe("where a link may lead", () => {
  it("is where Gradle keeps its releases", () => {
    for (const link of [
      "https://services.gradle.org/distributions/gradle-9.6.0-bin.zip",
      "https://downloads.gradle.org/distributions/gradle-9.6.0-bin.zip",
      "https://github.com/gradle/gradle-distributions/releases/download/v9.6.0/gradle-9.6.0-bin.zip",
      "https://release-assets.githubusercontent.com/github-production-release-asset/696192900/b5c?sig=x",
    ]) expect(mayFollow(link), link).toBe(true);
  });

  it("is nowhere else, so a room can't send anything out through it", () => {
    for (const link of [
      "http://services.gradle.org/distributions/gradle-9.6.0-bin.zip",
      "https://github.com/someone/else/releases/download/v1/x.zip",
      "https://github.com/gradle/gradle-distributions/../../someone/else",
      "https://github.com.evil.example/gradle/gradle-distributions/releases/download/x",
      "https://services.gradle.org:8443/distributions/x",
      "https://user:pass@services.gradle.org/distributions/x",
      "https://services.gradle.org/versions/current",
      "https://169.254.169.254/distributions/x",
      "file:///etc/passwd",
      "not a link",
    ]) expect(mayFollow(link), link).toBe(false);
  });
});
