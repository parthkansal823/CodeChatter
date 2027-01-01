# syntax=docker/dockerfile:1.7
#
# The per-room sandbox image (ADR 0003). Build context: sandbox/
#   pnpm sandbox:build          (dev: tags codechatter-sandbox:dev)
#   infra/compose.yaml          (production)
#
# User code and terminals run as ccuser (uid 10001). The file-sync agent runs
# as ccagent (uid 10002). They share group 10000 and a setgid /workspace, so
# each can edit the other's files, but neither can signal or trace the
# other's processes. The runner starts containers with no network, a
# read-only root filesystem and no capabilities.

# The agent, and the egress proxy that runs from this image while a room's
# owner allows package installs (ADR 0007): each bundled from TypeScript into
# one file (they have no dependencies).
FROM node:24-slim AS agent
WORKDIR /src
COPY agent/src ./src
RUN npx --yes esbuild@0.28.2 src/agent.ts src/egress.ts --bundle --platform=node --target=node24 --format=esm --outdir=/out --out-extension:.js=.mjs

FROM node:24-slim AS node

# cc-jail confines terminals, Run and the judge to the workspace with Landlock
# (see cc-jail.c). Built on its own and, like the agent, copied in last, so
# changing either doesn't rebuild the toolchains.
FROM debian:trixie-slim AS jail
RUN apt-get update \
 && apt-get install -y --no-install-recommends gcc libc6-dev \
 && rm -rf /var/lib/apt/lists/*
COPY image/cc-jail.c /src/cc-jail.c
RUN gcc -O2 -Wall -Werror -o /cc-jail /src/cc-jail.c

# Formatters for the editor's Format document (apps/runner/src/format.ts): Ruff for
# Python, clang-format for C and C++, shfmt for shell. Standalone binaries from a
# stage of their own (Debian's clang-format would bring all of LLVM), copied into
# both images late, so changing them doesn't rebuild the toolchains.
FROM debian:trixie-slim AS formatters
ARG RUFF_VERSION=0.11.0
ARG CLANG_FORMAT_VERSION=19.1.7
RUN apt-get update  && apt-get install -y --no-install-recommends python3-pip shfmt  && pip install --no-cache-dir --break-system-packages --target /tmp/py "ruff==${RUFF_VERSION}" "clang-format==${CLANG_FORMAT_VERSION}"  && mkdir /out  && cp /tmp/py/bin/ruff /out/ruff  && cp "$(find /tmp/py -type f -path '*/clang_format/data/bin/clang-format' | head -n 1)" /out/clang-format  && cp /usr/bin/shfmt /out/shfmt  && /out/ruff --version && /out/clang-format --version && /out/shfmt --version

# pixi gets a room the languages and programs its image doesn't have, from conda-forge
# (image/cc-tool): one static binary, checked against the SHA-256 GitHub publishes.
FROM debian:trixie-slim AS pixi
ARG PIXI_VERSION=v0.87.0
RUN set -eu; \
    apt-get update; apt-get install -y --no-install-recommends curl ca-certificates; rm -rf /var/lib/apt/lists/*; \
    case "$(uname -m)" in \
      x86_64) sum=8b101f60fcd7a3792e5788f92477f9e5d77ab7aa57f30ab25e244fbf7bac6aa7 ;; \
      aarch64) sum=d30d089b12d00802d01cb5c87a5a74b2259feee045b4fef75956249910c08f34 ;; \
      *) echo "no pixi for $(uname -m)" >&2; exit 1 ;; \
    esac; \
    curl -fsSL --retry 5 --retry-all-errors -o /tmp/pixi.tgz "https://github.com/prefix-dev/pixi/releases/download/${PIXI_VERSION}/pixi-$(uname -m)-unknown-linux-musl.tar.gz"; \
    echo "$sum  /tmp/pixi.tgz" | sha256sum -c -; \
    mkdir -p /out; tar -xzf /tmp/pixi.tgz -C /out; chmod 755 /out/pixi

# Language servers for the editor's IntelliSense (apps/runner/src/lsp.ts): Pyright for
# Python, a Node program like the rest of Node here. Its own stage and copied late,
# like the formatters.
FROM node:24-slim AS lsp
ARG PYRIGHT_VERSION=1.1.400
RUN npm install -g --prefix /tmp/npm "pyright@${PYRIGHT_VERSION}"  && mkdir -p /out/lib /out/bin  && mv /tmp/npm/lib/node_modules/pyright /out/lib/pyright  && ln -s /usr/local/lib/pyright/langserver.index.js /out/bin/pyright-langserver  && node /out/lib/pyright/index.js --version

# Shared by both images: the base languages, Node and the users.
FROM debian:trixie-slim AS core
RUN apt-get update \
 && apt-get install -y --no-install-recommends \
      python3 python3-venv python3-pip python3-pytest \
      gcc g++ make libc6-dev \
      default-jdk-headless \
      tmux git procps less nano ca-certificates \
      postgresql-client default-mysql-client redis-tools \
 && rm -rf /var/lib/apt/lists/* \
 # The room's databases (apps/runner/src/databases.ts) are reached on its private
 # network, where MySQL's self-signed certificate is expected; the MariaDB client
 # would otherwise refuse it.
 && mkdir -p /etc/mysql/conf.d \
 && printf '[client]\nskip-ssl-verify-server-cert\n' > /etc/mysql/conf.d/codechatter.cnf

# The Python data pack and notebooks: numpy, pandas and matplotlib, and Jupyter's kernel
# and client, which kernel.py drives for the runner (apps/runner/src/notebooks.ts). Its
# own layer, so the toolchains above stay cached.
RUN apt-get update \
 && apt-get install -y --no-install-recommends \
      python3-numpy python3-pandas python3-matplotlib python3-ipykernel python3-jupyter-client \
 && rm -rf /var/lib/apt/lists/*
COPY image/kernel.py /usr/local/lib/codechatter/kernel.py

# Node from the official image, copied without its ENV (NODE_VERSION, YARN_VERSION
# would otherwise leak into every program's environment; spike S2 finding 3).
COPY --from=node /usr/local/bin/node /usr/local/bin/node
COPY --from=node /usr/local/lib/node_modules /usr/local/lib/node_modules
RUN ln -s ../lib/node_modules/npm/bin/npm-cli.js /usr/local/bin/npm \
 && ln -s ../lib/node_modules/npm/bin/npx-cli.js /usr/local/bin/npx \
 && groupadd -g 10000 ccshared \
 && useradd -m -u 10001 -g 10000 -s /bin/bash ccuser \
 && useradd -M -u 10002 -g 10000 -s /usr/sbin/nologin ccagent \
 && mkdir -p /workspace /opt/ccagent \
 && chown 10002:10000 /workspace && chmod 2775 /workspace

COPY image/tmux.conf /etc/tmux.conf
COPY image/bashrc /etc/codechatter.bashrc
RUN cat /etc/codechatter.bashrc >> /etc/bash.bashrc
WORKDIR /workspace
ENTRYPOINT ["node", "/opt/ccagent/agent.mjs"]

# js-debug, VS Code's JavaScript debugger, as a standalone Debug Adapter Protocol server
# (apps/runner/src/debug.ts, through js-debug-bridge.mjs), checked against the SHA-256
# GitHub publishes for the release.
FROM debian:trixie-slim AS jsdebug
ARG JS_DEBUG_VERSION=v1.140.0
ARG JS_DEBUG_SHA256=27dab92937ec1ab35821ae955aac867544fe06a1b6307229049f2d789af10968
RUN apt-get update  && apt-get install -y --no-install-recommends curl ca-certificates  && rm -rf /var/lib/apt/lists/*  && curl -fsSL --retry 5 --retry-all-errors -o /tmp/js-debug.tgz "https://github.com/microsoft/vscode-js-debug/releases/download/${JS_DEBUG_VERSION}/js-debug-dap-${JS_DEBUG_VERSION}.tar.gz"  && echo "${JS_DEBUG_SHA256}  /tmp/js-debug.tgz" | sha256sum -c --quiet -  && mkdir -p /out  && tar -xzf /tmp/js-debug.tgz -C /out  && test -f /out/js-debug/src/dapDebugServer.js  && rm /tmp/js-debug.tgz

# DuckDB's Python package, for the Databases tool's DuckDB files and its SQL over the room's
# CSV, Parquet and JSON files (apps/runner/src/duckdb.ts): the wheel for the images' Python
# 3.13, checked against the SHA-256 PyPI publishes, with nothing else. Its full-text search is an extension sandboxes
# couldn't download, so it comes now; DuckDB checks an extension's signature when it loads one.
FROM debian:trixie-slim AS duckdb
ARG DUCKDB_VERSION=1.5.6
ARG DUCKDB_SHA256=644f54ce99b3b61844bc9a3fe80e0aecb1ea4084b1fffc4396d1569db6111679
RUN apt-get update  && apt-get install -y --no-install-recommends python3-pip  && rm -rf /var/lib/apt/lists/*  && echo "duckdb==${DUCKDB_VERSION} --hash=sha256:${DUCKDB_SHA256}" > /tmp/duckdb.txt  && pip install --no-cache-dir --break-system-packages --no-deps --only-binary :all: --require-hashes --target /out -r /tmp/duckdb.txt  && PYTHONPATH=/out python3 -c "import duckdb; print(duckdb.__version__); c = duckdb.connect(config={'extension_directory': '/out/codechatter_duckdb_extensions'}); c.execute('INSTALL fts'); c.execute('LOAD fts')"

# Code analysis (apps/runner/src/analysis.ts): scc and gitleaks, checked against the SHA-256 their releases
# publish, and lizard and bandit with their dependencies pinned by hash, in a folder of their own so they
# don't change what the room's Python imports.
FROM debian:trixie-slim AS analysis
ARG TARGETARCH
ARG SCC_VERSION=4.1.0
ARG GITLEAKS_VERSION=8.30.1
COPY image/analysis-requirements.txt /tmp/analysis-requirements.txt
RUN set -eu; \
    apt-get update; apt-get install -y --no-install-recommends curl ca-certificates python3-pip; rm -rf /var/lib/apt/lists/*; \
    case "${TARGETARCH:-amd64}" in \
      amd64) scc=x86_64; scc_sha=c7328436d3027f4357d3d7853f7dc3ac2bbcb4ca08f1adad91a27c593884079b; leaks=x64; leaks_sha=551f6fc83ea457d62a0d98237cbad105af8d557003051f41f3e7ca7b3f2470eb;; \
      arm64) scc=arm64; scc_sha=6e0d2a1f8d3540ba7df185477dec40bb7340f1b214bfd303147de5cad2bd7b8b; leaks=arm64; leaks_sha=e4a487ee7ccd7d3a7f7ec08657610aa3606637dab924210b3aee62570fb4b080;; \
      *) echo "No analysis tools for ${TARGETARCH}"; exit 1;; \
    esac; \
    get() { curl -fsSL --retry 5 --retry-all-errors "$@"; }; \
    get -o /tmp/scc.tgz "https://github.com/boyter/scc/releases/download/v${SCC_VERSION}/scc_Linux_${scc}.tar.gz"; \
    echo "${scc_sha}  /tmp/scc.tgz" | sha256sum -c -; \
    get -o /tmp/gitleaks.tgz "https://github.com/gitleaks/gitleaks/releases/download/v${GITLEAKS_VERSION}/gitleaks_${GITLEAKS_VERSION}_linux_${leaks}.tar.gz"; \
    echo "${leaks_sha}  /tmp/gitleaks.tgz" | sha256sum -c -; \
    mkdir -p /out/bin /out/lib/codechatter; \
    tar xzf /tmp/scc.tgz -C /out/bin scc; \
    tar xzf /tmp/gitleaks.tgz -C /out/bin gitleaks; \
    pip install --no-cache-dir --break-system-packages --require-hashes --target /out/lib/codechatter/analysis -r /tmp/analysis-requirements.txt
COPY image/gitleaks.toml /out/lib/codechatter/gitleaks.toml
# Ask the codebase (apps/runner/src/rag.ts) uses lizard and gitleaks from here.
COPY image/codebase_search.py /out/lib/codechatter/codebase_search.py
# Explain this data (apps/runner/src/data-summary.ts) uses DuckDB.
COPY image/summarize_data.py /out/lib/codechatter/summarize_data.py

# Evals (apps/runner/src/evals.ts): promptfoo, from a lockfile so that all its packages are checked against their
# hashes, with no install scripts. Its optional extras (other providers, PDFs, browsers) stay out, which takes it from
# 734 MB to under 270; the database binding is the one it can't start without, and its hash is in the lockfile too.
FROM node:24-slim AS evals
ARG TARGETARCH
COPY image/promptfoo/package.json image/promptfoo/package-lock.json /out/lib/codechatter/promptfoo/
RUN set -eu; \
    cd /out/lib/codechatter/promptfoo; \
    npm ci --omit=dev --omit=optional --ignore-scripts --no-audit --no-fund; \
    version=$(node -p "require('./node_modules/libsql/package.json').version"); \
    case "${TARGETARCH:-amd64}" in \
      amd64) binding=linux-x64-gnu;; \
      arm64) binding=linux-arm64-gnu;; \
      *) echo "No database binding for ${TARGETARCH}"; exit 1;; \
    esac; \
    npm install --no-save --omit=dev --omit=optional --ignore-scripts --no-audit --no-fund "@libsql/${binding}@${version}"; \
    rm -rf /root/.npm; \
    mkdir -p /out/bin; \
    ln -s /usr/local/lib/codechatter/promptfoo/node_modules/.bin/promptfoo /out/bin/promptfoo; \
    ./node_modules/.bin/promptfoo --version

# The MCP tool (apps/runner/src/mcp.ts): the official MCP Inspector, from a lockfile so that all its packages are
# checked against their hashes, with no install scripts. Only its command line is used.
FROM node:24-slim AS mcpinspector
COPY image/mcp-inspector/package.json image/mcp-inspector/package-lock.json /out/lib/codechatter/mcp-inspector/
RUN set -eu; \
    cd /out/lib/codechatter/mcp-inspector; \
    npm ci --omit=dev --ignore-scripts --no-audit --no-fund; \
    rm -rf /root/.npm; \
    mkdir -p /out/bin; \
    ln -s /usr/local/lib/codechatter/mcp-inspector/node_modules/.bin/mcp-inspector /out/bin/mcp-inspector; \
    ./node_modules/.bin/mcp-inspector --version

# The Werk tool (apps/runner/src/werk.ts): n8n's open-source agent (Apache-2.0), its command line from its GitHub release, as it isn't on
# npm, through a lockfile so that it and its packages are checked against their hashes, with no install scripts. The Postgres it keeps
# threads in goes: every run here is one that keeps nothing (--ephemeral), and it's half the size.
FROM node:24-slim AS werk
COPY image/werk/package.json image/werk/package-lock.json image/werk/LICENSE /out/lib/codechatter/werk/
RUN set -eu; \
    cd /out/lib/codechatter/werk; \
    npm ci --omit=dev --ignore-scripts --no-audit --no-fund; \
    rm -rf /root/.npm node_modules/embedded-postgres node_modules/@embedded-postgres; \
    mkdir -p /out/bin; \
    ln -s /usr/local/lib/codechatter/werk/node_modules/@n8n-werk/cli/dist/werk.mjs /out/bin/werk; \
    chmod 755 node_modules/@n8n-werk/cli/dist/werk.mjs; \
    head -c 2 node_modules/@n8n-werk/cli/dist/werk.mjs | grep -q '#!'; \
    node node_modules/@n8n-werk/cli/dist/werk.mjs --version

# The Flow tool (apps/runner/src/flow.ts): dbt Core with its DuckDB adapter, pinned by hash, in a folder of their own so they don't change
# what the room's Python imports. DuckDB and pandas are the image's. No version check and no telemetry (image/dbt). Its programs in bin go, as
# dbt runs from image/dbt. dbt-core-experimental-parser is left out of the list: a 170 MB program for a parser that's off unless it's asked for.
FROM debian:trixie-slim AS flow
COPY image/flow-requirements.txt /tmp/flow-requirements.txt
RUN set -eu; \
    apt-get update; apt-get install -y --no-install-recommends python3-pip; rm -rf /var/lib/apt/lists/*; \
    target=/out/lib/codechatter/flow; \
    pip install --no-cache-dir --break-system-packages --retries 10 --resume-retries 10 --timeout 120 --no-deps --only-binary :all: --require-hashes --target "$target" -r /tmp/flow-requirements.txt; \
    rm -rf "$target/bin"; \
    PYTHONPATH="$target" python3 -c "import dbt.cli.main"
COPY image/flow.py /out/lib/codechatter/flow.py
# The Pipelines tool (apps/runner/src/pipelines.ts), which reads YAML with dbt's own PyYAML.
COPY image/pipeline.py /out/lib/codechatter/pipeline.py
COPY image/flow-profiles.yml /out/lib/codechatter/flow-profile/profiles.yml
COPY --chmod=755 image/dbt /out/bin/dbt

# AutoML recipes in the Flow tool: FLAML with scikit-learn, LightGBM and XGBoost's CPU build, pinned by hash, on the numpy, scipy and pandas the
# images already have, which is why it's 85 MB rather than 300. In a folder Python looks in last, so whatever a room installs comes first.
FROM debian:trixie-slim AS automl
COPY image/automl-requirements.txt /tmp/automl-requirements.txt
RUN set -eu; \
    apt-get update; apt-get install -y --no-install-recommends python3-pip; rm -rf /var/lib/apt/lists/*; \
    target=/out/lib/codechatter/automl; \
    pip install --no-cache-dir --break-system-packages --retries 10 --resume-retries 10 --timeout 120 --no-deps --only-binary :all: --require-hashes --target "$target" -r /tmp/automl-requirements.txt; \
    rm -rf "$target/bin"; \
    mkdir /pth; echo /usr/local/lib/codechatter/automl > /pth/codechatter-automl.pth

# Automations (apps/runner/src/automations.ts): Activepieces' real engine, one file from its official image at this digest, MIT like everything outside its ee folders, and its
# pieces from a lockfile, so all their packages are checked against their hashes, with no install scripts. No Activepieces server: a small host of ours (image/automation/host.mjs)
# drives the engine, in each room's own sandbox, so rooms stay apart and nothing runs when nothing's asked for. Pieces that won't load fail this build.
FROM activepieces/activepieces:0.92.3-hotfix.2@sha256:3aa4093ca5774589a861703f20a22c250891fe31c56edb9a516a7deaeb04b165 AS apengine
FROM node:24-slim AS automation
COPY image/automation/package.json image/automation/package-lock.json image/automation/host.mjs image/automation/engine-call.mjs image/automation/builtins.mjs image/automation/files.mjs image/automation/runs.mjs image/automation/tables.mjs image/automation/ai-steps.mjs image/automation/ai-agent.mjs image/automation/prepare.mjs /out/lib/codechatter/automation/
COPY --from=apengine /usr/src/app/dist/packages/engine/main.js /out/lib/codechatter/automation/engine/main.js
COPY image/automation.py /out/lib/codechatter/automation.py
RUN set -eu; \
    cd /out/lib/codechatter/automation; \
    npm ci --omit=dev --no-audit --no-fund --ignore-scripts; \
    rm -rf /root/.npm; \
    echo '{"type":"commonjs"}' > engine/package.json; \
    node prepare.mjs; \
    rm prepare.mjs

# Lighthouse (apps/runner/src/lighthouse.ts), for the room's browser: Google's own, from a lockfile so that all its packages are checked against
# their hashes, with no install scripts. It runs the image's Chromium (below) against a server in the sandbox.
FROM node:24-slim AS lighthouse
COPY image/lighthouse/package.json image/lighthouse/package-lock.json /out/lib/codechatter/lighthouse/
COPY image/lighthouse.py /out/lib/codechatter/lighthouse.py
RUN set -eu;     cd /out/lib/codechatter/lighthouse;     npm ci --omit=dev --ignore-scripts --no-audit --no-fund;     rm -rf /root/.npm;     node node_modules/lighthouse/cli/index.js --version

# The lakehouse (apps/runner/src/lakehouse.ts), for the full image, as it needs Java: Spark, Delta Lake and MLflow, pinned by
# hash, in a folder of their own that Python looks in last, so they don't change what the room's Python imports. Delta Lake's
# jars go in with Spark's, checked against the SHA-256 worked out when they were pinned (and Maven Central's SHA-1 then), so
# nothing needs downloading at run time. DuckDB's Delta extension reads the tables without starting Spark.
FROM debian:trixie-slim AS lakehouse
ARG DUCKDB_VERSION=1.5.6
COPY image/lakehouse-requirements.txt /tmp/lakehouse-requirements.txt
RUN set -eu; \
    apt-get update; apt-get install -y --no-install-recommends curl ca-certificates python3-pip; rm -rf /var/lib/apt/lists/*; \
    target=/out/lib/codechatter/lakehouse; \
    pip install --no-cache-dir --break-system-packages --retries 10 --resume-retries 10 --timeout 120 --require-hashes --target "$target" -r /tmp/lakehouse-requirements.txt; \
    get() { curl -fsSL --retry 5 --retry-all-errors "$@"; }; \
    maven=https://repo1.maven.org/maven2/io/delta; \
    get -o "$target/pyspark/jars/delta-spark_2.13-4.0.0.jar" "$maven/delta-spark_2.13/4.0.0/delta-spark_2.13-4.0.0.jar"; \
    echo "538511702aae0ef6973a6a70af3d4543c9009f8edbed786a00737e2d3cd7f04e  $target/pyspark/jars/delta-spark_2.13-4.0.0.jar" | sha256sum -c -; \
    get -o "$target/pyspark/jars/delta-storage-4.0.0.jar" "$maven/delta-storage/4.0.0/delta-storage-4.0.0.jar"; \
    echo "9bdb9fb450f1e119eba53feb427f331b0d09072d26485b8273883ad72c9a2e1d  $target/pyspark/jars/delta-storage-4.0.0.jar" | sha256sum -c -; \
    pip install --no-cache-dir --break-system-packages --no-deps --only-binary :all: --target /tmp/duckdb "duckdb==${DUCKDB_VERSION}"; \
    PYTHONPATH=/tmp/duckdb python3 -c "import duckdb; c = duckdb.connect(config={'extension_directory': '$target/duckdb-extensions'}); c.execute('INSTALL delta'); c.execute('LOAD delta')"; \
    rm -rf "$target/bin"
COPY image/lakehouse.py /out/lib/codechatter/lakehouse/lakehouse.py
COPY image/lakehouse_info.py /out/lib/codechatter/lakehouse_info.py

# pgvector for the rooms' PostgreSQL (apps/runner/src/pgvector.ts): built on the image they run, checked against its hash, for any processor of its kind.
# It's only files here: PostgreSQL gets them from this image, and loads them. A new version of either changes the label below.
FROM postgres:18-alpine AS pgvector
ARG PGVECTOR_VERSION=0.8.7
ARG PGVECTOR_SHA256=cac0b10c360f05b2d521200105ba3697e773d4cd3731f5a915a7e37ebe0bea85
RUN set -eu; \
    apk add --no-cache build-base curl; \
    curl -fsSL --retry 5 --retry-all-errors -o /tmp/pgvector.tgz "https://github.com/pgvector/pgvector/archive/refs/tags/v${PGVECTOR_VERSION}.tar.gz"; \
    echo "${PGVECTOR_SHA256}  /tmp/pgvector.tgz" | sha256sum -c -; \
    mkdir -p /src /out/lib /out/extension; tar xzf /tmp/pgvector.tgz -C /src --strip-components=1; cd /src; \
    make OPTFLAGS="" with_llvm=no; make install with_llvm=no DESTDIR=/made; \
    cp /made/usr/local/lib/postgresql/vector.so /out/lib/; strip /out/lib/vector.so; \
    cp /made/usr/local/share/postgresql/extension/vector* /out/extension/; cp LICENSE /out/

# The base image: what every room gets by default.
FROM core AS base
# clangd, the C and C++ language server (apps/runner/src/lsp.ts); its own layer.
RUN apt-get update  && apt-get install -y --no-install-recommends clangd  && rm -rf /var/lib/apt/lists/*
# Chromium, for Lighthouse in the room's browser; its own layer.
RUN apt-get update  && apt-get install -y --no-install-recommends chromium fonts-liberation  && rm -rf /var/lib/apt/lists/*  && chromium --version
COPY --from=formatters /out/ /usr/local/bin/
COPY --from=lsp /out/ /usr/local/
COPY --from=jsdebug /out/js-debug /usr/local/lib/js-debug
COPY image/js-debug-bridge.mjs image/android.py /usr/local/lib/codechatter/
COPY --from=duckdb /out/ /usr/local/lib/python3.13/dist-packages/
COPY --from=analysis /out/ /usr/local/
COPY --from=evals /out/ /usr/local/
COPY --from=mcpinspector /out/ /usr/local/
COPY --from=werk /out/ /usr/local/
COPY --from=flow /out/ /usr/local/
COPY --from=automl /out/ /usr/local/
COPY --from=automl /pth/ /usr/lib/python3/dist-packages/
COPY --from=automation /out/ /usr/local/
COPY --from=lighthouse /out/ /usr/local/
COPY image/gitconfig /etc/gitconfig
COPY --from=pixi /out/ /usr/local/bin/
COPY --chmod=755 image/cc-tool image/gradle image/flutter /usr/local/bin/
# In terminals, what the room got for itself comes before the image's. Here, not in image/bashrc, so the toolchains' layers stay cached.
RUN echo 'PATH="$HOME/.cc-tools/bin:$PATH"' >> /etc/bash.bashrc
COPY --from=jail /cc-jail /usr/local/bin/cc-jail
COPY --from=agent /out/ /opt/ccagent/
COPY --from=pgvector /out/ /usr/local/lib/codechatter/pgvector/
LABEL codechatter.pgvector=0.8.7-pg18
# Marks it, so a rebuild can remove the copy it replaces (pnpm docker:tidy).
LABEL codechatter.sandbox=1
USER 10002

# Downloads for the full image, each in a stage of its own: changing the shared
# layers (core) doesn't fetch them again, and they download while the
# toolchains install. Every download retries when a connection drops.
FROM debian:trixie-slim AS fetch
RUN apt-get update  && apt-get install -y --no-install-recommends curl ca-certificates unzip  && rm -rf /var/lib/apt/lists/*

# Kotlin's Debian package is years old, so the official compiler is used instead.
FROM fetch AS kotlin
ARG KOTLIN_VERSION=2.2.0
RUN curl -fsSL --retry 5 --retry-all-errors -o /tmp/kotlin.zip "https://github.com/JetBrains/kotlin/releases/download/v${KOTLIN_VERSION}/kotlin-compiler-${KOTLIN_VERSION}.zip"  && unzip -q /tmp/kotlin.zip -d /out  && rm /tmp/kotlin.zip

# The Kubernetes playground (`k8s up`): kubectl and Helm, and KWOK, a real API
# server with simulated nodes that runs unprivileged and offline. Kubernetes and
# Helm downloads are checked against their published SHA-256 sums. Inside the
# loop, `|| exit 1` is what stops the build on a bad checksum: in an && chain
# the shell ignores set -e there, and only the last file's check would count.
FROM fetch AS java
# Java's language server, Eclipse JDT LS (apps/runner/src/lsp.ts; it runs on Java 25, installed with it),
# and google-java-format for Format document (apps/runner/src/format.ts), each checked against
# the SHA-256 its publisher gives: Eclipse's .sha256 file, GitHub's digest.
ARG JDTLS_VERSION=1.62.0
ARG JDTLS_BUILD=202610131109
ARG JDTLS_SHA256=f587dafd8410633c2c2bf005e853a2bbb03cddee88933d49bfe6d9cb1cf09342
ARG GJF_VERSION=1.37.0
ARG GJF_SHA256=834b2a0c38cb774953322a84b5ca3f2f40dd3156650b3cd44d3b744345962f7a
# java-debug, the Java debugger, which runs inside JDT LS (apps/runner/src/debug.ts): the plugin
# jar from VS Code's Java debugger extension on Open VSX, checked against Open VSX's SHA-256.
ARG JAVA_DEBUG_VERSION=0.60.0
ARG JAVA_DEBUG_SHA256=f09ebe358a7b08b3c17b21b8d8207b0649acad120eb6f1604dc4f15379f59d66
RUN set -eu; get() { curl -fsSL --retry 5 --retry-all-errors "$@"; }  && get -o /tmp/java-debug.vsix "https://open-vsx.org/api/vscjava/vscode-java-debug/${JAVA_DEBUG_VERSION}/file/vscjava.vscode-java-debug-${JAVA_DEBUG_VERSION}.vsix"  && echo "${JAVA_DEBUG_SHA256}  /tmp/java-debug.vsix" | sha256sum -c --quiet -  && mkdir -p /tmp/java-debug /out/java-debug  && unzip -q /tmp/java-debug.vsix 'extension/server/com.microsoft.java.debug.plugin-*.jar' -d /tmp/java-debug  && mv /tmp/java-debug/extension/server/com.microsoft.java.debug.plugin-*.jar /out/java-debug/com.microsoft.java.debug.plugin.jar  && rm -rf /tmp/java-debug /tmp/java-debug.vsix
RUN set -eu; get() { curl -fsSL --retry 5 --retry-all-errors "$@"; }  && get -o /tmp/jdtls.tgz "https://download.eclipse.org/jdtls/milestones/${JDTLS_VERSION}/jdt-language-server-${JDTLS_VERSION}-${JDTLS_BUILD}.tar.gz"  && echo "${JDTLS_SHA256}  /tmp/jdtls.tgz" | sha256sum -c --quiet -  && mkdir -p /out/jdtls  && tar -xzf /tmp/jdtls.tgz -C /out/jdtls  && rm /tmp/jdtls.tgz  && ls /out/jdtls/plugins/org.eclipse.equinox.launcher_*.jar  && get -o /out/google-java-format.jar "https://github.com/google/google-java-format/releases/download/v${GJF_VERSION}/google-java-format-${GJF_VERSION}-all-deps.jar"  && echo "${GJF_SHA256}  /out/google-java-format.jar" | sha256sum -c --quiet -

FROM fetch AS k8s
ARG K8S_VERSION=v1.37.1
ARG KWOK_VERSION=v0.8.0
ARG ETCD_VERSION=v3.6.10
ARG HELM_VERSION=v4.3.0
RUN set -eu; B=/out/k8s; mkdir -p "$B"; cd "$B"; get() { curl -fsSL --retry 5 --retry-all-errors "$@"; }  && for c in kube-apiserver kube-controller-manager kube-scheduler kubectl; do       get -o "$c" "https://dl.k8s.io/release/${K8S_VERSION}/bin/linux/amd64/$c" || exit 1;       echo "$(get "https://dl.k8s.io/release/${K8S_VERSION}/bin/linux/amd64/$c.sha256")  $c" | sha256sum -c --quiet - || exit 1;     done  && get -o kwokctl "https://github.com/kubernetes-sigs/kwok/releases/download/${KWOK_VERSION}/kwokctl-linux-amd64"  && get -o kwok "https://github.com/kubernetes-sigs/kwok/releases/download/${KWOK_VERSION}/kwok-linux-amd64"  && get "https://github.com/etcd-io/etcd/releases/download/${ETCD_VERSION}/etcd-${ETCD_VERSION}-linux-amd64.tar.gz" | tar -xz -C /tmp  && mv "/tmp/etcd-${ETCD_VERSION}-linux-amd64/etcd" etcd && rm -rf "/tmp/etcd-${ETCD_VERSION}-linux-amd64"  && get -o /tmp/helm.tgz "https://get.helm.sh/helm-${HELM_VERSION}-linux-amd64.tar.gz"  && echo "$(get "https://get.helm.sh/helm-${HELM_VERSION}-linux-amd64.tar.gz.sha256sum" | cut -d' ' -f1)  /tmp/helm.tgz" | sha256sum -c --quiet -  && tar -xzf /tmp/helm.tgz -C /tmp && mv /tmp/linux-amd64/helm helm && rm -rf /tmp/helm.tgz /tmp/linux-amd64  && chmod 755 ./*

# kubeconform, and Kubernetes JSON schemas for it made from the OpenAPI spec of the
# playground's Kubernetes version (image/k8s-schemas.py; K8S_VERSION as in the k8s stage), so
# manifests can be checked without a cluster. Both downloads are checked against SHA-256 sums:
# kubeconform's as GitHub publishes it, the spec's as it was when pinned. The build checks a
# good manifest passes and a misspelt field doesn't.
FROM debian:trixie-slim AS kubeschemas
ARG K8S_VERSION=v1.37.1
ARG K8S_SPEC_SHA256=465276aedf437726de5a6ed23a41b86d78bb0d347edf251a755ae26a93cdd8a6
ARG KUBECONFORM_VERSION=v0.8.0
ARG KUBECONFORM_SHA256=9bc2bffbf71f261128533edaf912153948b7ff238f9a531ae6d34466ec287883
COPY image/k8s-schemas.py /tmp/k8s-schemas.py
RUN set -eu; apt-get update  && apt-get install -y --no-install-recommends curl ca-certificates python3  && rm -rf /var/lib/apt/lists/*  && curl -fsSL --retry 5 --retry-all-errors -o /tmp/kubeconform.tgz "https://github.com/yannh/kubeconform/releases/download/${KUBECONFORM_VERSION}/kubeconform-linux-amd64.tar.gz"  && echo "${KUBECONFORM_SHA256}  /tmp/kubeconform.tgz" | sha256sum -c --quiet -  && mkdir -p /out/bin  && tar -xzf /tmp/kubeconform.tgz -C /out/bin kubeconform  && curl -fsSL --retry 5 --retry-all-errors -o /tmp/swagger.json "https://raw.githubusercontent.com/kubernetes/kubernetes/${K8S_VERSION}/api/openapi-spec/swagger.json"  && echo "${K8S_SPEC_SHA256}  /tmp/swagger.json" | sha256sum -c --quiet -  && python3 /tmp/k8s-schemas.py /tmp/swagger.json /out/schemas  && check() { /out/bin/kubeconform -strict -summary -schema-location '/out/schemas/{{ .ResourceKind }}{{ .KindSuffix }}.json' -; }  && echo '{"apiVersion": "apps/v1", "kind": "Deployment", "metadata": {"name": "web", "creationTimestamp": null}, "spec": {"replicas": 2, "selector": {"matchLabels": {"app": "web"}}, "template": {"metadata": {"labels": {"app": "web"}}, "spec": {"containers": [{"name": "web", "image": "nginx", "ports": [{"containerPort": 80}], "resources": {"limits": {"cpu": "500m"}}}]}}}}' | check  && ! echo '{"apiVersion": "apps/v1", "kind": "Deployment", "metadata": {"name": "web"}, "spec": {"replica": 2, "selector": {"matchLabels": {"app": "web"}}, "template": {"spec": {"containers": [{"name": "web", "image": "nginx"}]}}}}' | check  && rm -f /tmp/kubeconform.tgz /tmp/swagger.json

# The full image: every language the run plans know (apps/runner/src/plans.ts).
#   pnpm sandbox:build:full     (dev: tags codechatter-sandbox:full; point SANDBOX_IMAGE at it)
# Most toolchains come from Debian; apt downloads are cached between builds.
# Toolchains live under /usr, where the jail lets programs run.
FROM core AS full
RUN --mount=type=cache,target=/var/cache/apt,sharing=locked     --mount=type=cache,target=/var/lib/apt/lists,sharing=locked     rm -f /etc/apt/apt.conf.d/docker-clean  && apt-get update  && apt-get install -y --no-install-recommends       golang-go rustc cargo ruby php-cli perl lua5.4 r-base-core       gfortran nasm fp-compiler fp-units-rtl gnucobol3 swi-prolog-nox sqlite3       ocaml-nox ghc elixir erlang-nox racket clojure       mono-mcs mono-runtime gdc gnat groovy crystal       curl unzip
# Chromium, for Lighthouse in the room's browser; its own layer, so the languages' layer above stays as it is.
RUN apt-get update  && apt-get install -y --no-install-recommends chromium fonts-liberation  && rm -rf /var/lib/apt/lists/*  && chromium --version
COPY --from=kotlin /out/kotlinc /usr/local/lib/kotlinc
COPY --from=k8s /out/k8s /usr/local/lib/k8s
RUN ln -s ../lib/kotlinc/bin/kotlinc /usr/local/bin/kotlinc  && ln -s ../lib/k8s/kubectl ../lib/k8s/helm ../lib/k8s/kwokctl /usr/local/bin/
COPY --chmod=755 image/k8s /usr/local/bin/k8s
COPY image/kwok.yaml /usr/local/lib/k8s/kwok.yaml
COPY --from=kubeschemas /out/bin/kubeconform /usr/local/bin/kubeconform
COPY --from=kubeschemas /out/schemas /usr/local/share/kubernetes-schemas
COPY --from=java /out/jdtls /usr/local/lib/jdtls
COPY --from=java /out/google-java-format.jar /usr/local/lib/google-java-format.jar
COPY --from=java /out/java-debug /usr/local/lib/java-debug
COPY --chmod=755 image/jdtls image/google-java-format /usr/local/bin/
# rustfmt for Format document (gofmt comes with Go), the language servers for C and C++,
# Go and Rust (apps/runner/src/lsp.ts; rust-src lets rust-analyzer read the standard library),
# and Delve, Go's debugger (apps/runner/src/debug.ts); a layer of their own, so the big one stays cached.
# Java 25's runtime is only for JDT LS (image/jdtls), which needs it: rooms' `java` stays 21.
# Maven builds Java projects (the Spring Boot template); its settings send it through the room's package proxy.
# Composer and the PHP extensions Laravel needs (the Laravel template); Composer reads HTTPS_PROXY.
RUN --mount=type=cache,target=/var/cache/apt,sharing=locked     --mount=type=cache,target=/var/lib/apt/lists,sharing=locked     apt-get update  && apt-get install -y --no-install-recommends rustfmt clangd gopls rust-analyzer rust-src delve openjdk-25-jre-headless maven composer php-mbstring php-xml php-curl php-sqlite3 php-zip php-bcmath php-intl  && update-alternatives --set java /usr/lib/jvm/java-21-openjdk-amd64/bin/java  && java -version 2>&1 | grep -q '"21'
COPY image/maven-settings.xml /etc/maven/settings.xml
# LaTeX (apps/runner/src/latex.ts): TeX Live from Debian with latexmk and biber, and what papers usually ask for: TikZ, siunitx and journals' classes
# such as IEEE's and ACM's. A layer of its own, as it's over a gigabyte, which is why it's only in the full image.
RUN --mount=type=cache,target=/var/cache/apt,sharing=locked     --mount=type=cache,target=/var/lib/apt/lists,sharing=locked     apt-get update  && apt-get install -y --no-install-recommends latexmk texlive-latex-base texlive-latex-recommended texlive-latex-extra texlive-fonts-recommended texlive-bibtex-extra texlive-pictures texlive-science texlive-publishers biber lmodern
COPY image/latex_build.py /usr/local/lib/codechatter/latex_build.py
COPY --from=formatters /out/ /usr/local/bin/
COPY --from=lsp /out/ /usr/local/
COPY --from=jsdebug /out/js-debug /usr/local/lib/js-debug
COPY image/js-debug-bridge.mjs image/android.py /usr/local/lib/codechatter/
COPY --from=duckdb /out/ /usr/local/lib/python3.13/dist-packages/
COPY --from=analysis /out/ /usr/local/
COPY --from=evals /out/ /usr/local/
COPY --from=mcpinspector /out/ /usr/local/
COPY --from=werk /out/ /usr/local/
COPY --from=flow /out/ /usr/local/
COPY --from=automl /out/ /usr/local/
COPY --from=automl /pth/ /usr/lib/python3/dist-packages/
COPY --from=automation /out/ /usr/local/
COPY --from=lighthouse /out/ /usr/local/
COPY --from=lakehouse /out/ /usr/local/
# Debian's typing_extensions is found before the lakehouse's own and is too old for its pydantic, so the newer one goes where Python looks first.
RUN echo /usr/local/lib/codechatter/lakehouse > /usr/lib/python3/dist-packages/codechatter-lakehouse.pth; \
    cp /usr/local/lib/codechatter/lakehouse/typing_extensions.py /usr/local/lib/python3.13/dist-packages/; \
    python3 -c "import mlflow, pyspark"
# Bundler, and what building gems with C parts needs (bigdecimal, puma and most others of Rails'); a layer of its own, as the big ones above stay cached.
RUN --mount=type=cache,target=/var/cache/apt,sharing=locked \
    --mount=type=cache,target=/var/lib/apt/lists,sharing=locked \
    apt-get update \
 && apt-get install -y --no-install-recommends ruby-bundler ruby-dev libyaml-dev \
 && bundle --version
COPY image/gitconfig /etc/gitconfig
COPY --from=pixi /out/ /usr/local/bin/
COPY --chmod=755 image/cc-tool image/gradle image/flutter /usr/local/bin/
# In terminals, what the room got for itself comes before the image's. Here, not in image/bashrc, so the toolchains' layers stay cached.
RUN echo 'PATH="$HOME/.cc-tools/bin:$PATH"' >> /etc/bash.bashrc
COPY --from=jail /cc-jail /usr/local/bin/cc-jail
COPY --from=agent /out/ /opt/ccagent/
COPY --from=pgvector /out/ /usr/local/lib/codechatter/pgvector/
LABEL codechatter.pgvector=0.8.7-pg18
# Marks it, so a rebuild can remove the copy it replaces (pnpm docker:tidy).
LABEL codechatter.sandbox=1
USER 10002
