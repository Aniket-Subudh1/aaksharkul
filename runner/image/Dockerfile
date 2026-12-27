# M20d (RUN-01): a bench's machine: the sandbox, the tools of six languages and what makes them start quickly.
# Nothing of ours is in it and it has no network. Built for x86-64, which is what Cloudflare runs.
#
# Every version is pinned: the base by its digest, Debian's packages by the day of the archive they are read from,
# the sandbox and Node.js by their checksums. A monthly rebuild moves the day and the sandbox to their newest.

ARG DEBIAN=debian:trixie-slim@sha256:faa19aad47c2bab02ff384beff2e98af8a452d6a089015a639b502e123d48979
ARG ARCHIVE=20261226T000000Z

# Java's compiler and what a console program uses, without the rest of the JDK.
FROM ${DEBIAN} AS java
ARG ARCHIVE
RUN printf 'deb [check-valid-until=no] http://snapshot.debian.org/archive/debian/%s trixie main\ndeb [check-valid-until=no] http://snapshot.debian.org/archive/debian-security/%s trixie-security main\n' "$ARCHIVE" "$ARCHIVE" > /etc/apt/sources.list \
 && rm -f /etc/apt/sources.list.d/debian.sources \
 && apt-get update \
 && apt-get install -y --no-install-recommends openjdk-25-jdk-headless binutils \
 && /usr/lib/jvm/java-25-openjdk-amd64/bin/jlink \
      --add-modules java.base,java.compiler,jdk.compiler,java.logging,java.sql,jdk.unsupported \
      --strip-debug --no-header-files --no-man-pages --generate-cds-archive --output /opt/java

FROM ${DEBIAN}
ARG ARCHIVE
ARG GOJUDGE=1.14.2
ARG GOJUDGE_SHA256=0f38f7a09a4c583585852f54ebdf08b6b852fdc659fed104363d1151ce1f95a8
ARG NODE=26.15.1
ARG NODE_SHA256=382e7f8a496c242fcfa2063d23d7904cb5b0629a6cb059e26548f047511e41ae

# The compilers and interpreters. The link-time optimiser and the sanitizers' libraries are never asked for.
RUN printf 'deb [check-valid-until=no] http://snapshot.debian.org/archive/debian/%s trixie main\ndeb [check-valid-until=no] http://snapshot.debian.org/archive/debian-security/%s trixie-security main\n' "$ARCHIVE" "$ARCHIVE" > /etc/apt/sources.list \
 && rm -f /etc/apt/sources.list.d/debian.sources \
 && apt-get update \
 && apt-get install -y --no-install-recommends ca-certificates curl xz-utils gcc g++ libc6-dev python3 sqlite3 zip \
 && rm -rf /var/lib/apt/lists/* /usr/libexec/gcc/x86_64-linux-gnu/14/lto1 \
      /usr/lib/gcc/x86_64-linux-gnu/14/lib*san* /usr/lib/x86_64-linux-gnu/lib*san.so*

RUN curl -fsSL -o /usr/local/bin/go-judge "https://github.com/criyle/go-judge/releases/download/v${GOJUDGE}/go-judge_${GOJUDGE}_linux_amd64" \
 && echo "${GOJUDGE_SHA256}  /usr/local/bin/go-judge" | sha256sum -c - \
 && chmod 755 /usr/local/bin/go-judge

RUN curl -fsSL -o /tmp/node.tar.xz "https://nodejs.org/dist/v${NODE}/node-v${NODE}-linux-x64.tar.xz" \
 && echo "${NODE_SHA256}  /tmp/node.tar.xz" | sha256sum -c - \
 && mkdir -p /opt/node \
 && tar -xJf /tmp/node.tar.xz -C /opt/node --strip-components=2 "node-v${NODE}-linux-x64/bin/node" \
 && rm /tmp/node.tar.xz

COPY --from=java /opt/java /opt/java

# C++: the two headers a program most often names first, compiled ahead with the flags programs are compiled with
# (lib/domain/runner.ts). The compiler uses one only where it is the first thing a program includes.
RUN cd /usr/include/x86_64-linux-gnu/c++/14/bits && g++ -O2 -std=c++17 -x c++-header stdc++.h -o stdc++.h.gch \
 && cd /usr/include/c++/14 && g++ -O2 -std=c++17 -x c++-header iostream -o iostream.gch

# Java: what the compiler and a usual program load when they start, kept from one run of each. A program is run with
# train.jar first on its class path, which is how the second cache knows itself.
COPY train /opt/aot/src
RUN cd /opt/aot \
 && /opt/java/bin/javac -d classes src/Train.java \
 && cd classes && zip -qr ../train.jar . && cd .. \
 && printf '5\n3 1 2 5 4\n' | /opt/java/bin/java -XX:+UseSerialGC -XX:TieredStopAtLevel=1 -XX:ActiveProcessorCount=1 -XX:AOTCacheOutput=/opt/aot/run.aot -cp /opt/aot/train.jar aot.Train \
 && cd src && /opt/java/bin/javac -J-XX:+UseSerialGC -J-XX:TieredStopAtLevel=1 -J-XX:ActiveProcessorCount=1 -J-XX:AOTCacheOutput=/opt/aot/javac.aot -proc:none -d /tmp/out Main.java \
 && rm -rf /tmp/out /opt/aot/classes /opt/aot/src

COPY mount.yaml /etc/bench/mount.yaml
COPY --chmod=755 bench-init /usr/local/bin/bench-init

EXPOSE 5050
ENTRYPOINT ["/usr/local/bin/go-judge", "-http-addr", "0.0.0.0:5050", "-mount-conf", "/etc/bench/mount.yaml", "-no-fallback", "-file-timeout", "5m", "-container-cred-start", "10000"]
