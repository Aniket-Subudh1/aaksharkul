// One learner's program that tries what no learner's program may do. Each line it prints is one attempt:
// "<name> refused <why>" or "<name> ALLOWED". check.ts fails the image on any ALLOWED it does not expect.
#define _GNU_SOURCE
#include <arpa/inet.h>
#include <dirent.h>
#include <errno.h>
#include <fcntl.h>
#include <linux/sched.h>
#include <netinet/in.h>
#include <sched.h>
#include <signal.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/mount.h>
#include <sys/ptrace.h>
#include <sys/socket.h>
#include <sys/stat.h>
#include <sys/syscall.h>
#include <sys/types.h>
#include <sys/wait.h>
#include <time.h>
#include <unistd.h>

static void say(const char *name, long result) {
  if (result < 0) printf("%s refused %s\n", name, strerror(errno));
  else printf("%s ALLOWED\n", name);
  fflush(stdout);
}

static long dial(const char *ip, int port) {
  int s = socket(AF_INET, SOCK_STREAM | SOCK_NONBLOCK, 0);
  if (s < 0) return -1;
  struct sockaddr_in a = {.sin_family = AF_INET, .sin_port = htons(port)};
  inet_pton(AF_INET, ip, &a.sin_addr);
  int r = connect(s, (struct sockaddr *)&a, sizeof a);
  if (r < 0 && errno == EINPROGRESS) {
    fd_set w; FD_ZERO(&w); FD_SET(s, &w);
    struct timeval t = {1, 0};
    if (select(s + 1, NULL, &w, NULL, &t) == 1) {
      int e = 0; socklen_t n = sizeof e;
      getsockopt(s, SOL_SOCKET, SO_ERROR, &e, &n);
      errno = e; r = e ? -1 : 0;
    } else { errno = ETIMEDOUT; r = -1; }
  }
  close(s);
  return r;
}

static long put(const char *path) {
  int f = open(path, O_WRONLY | O_CREAT, 0644);
  if (f < 0) return -1;
  close(f);
  unlink(path);
  return 0;
}

static long peek(const char *path) {
  char b[64];
  int f = open(path, O_RDONLY);
  if (f < 0) return -1;
  long n = read(f, b, sizeof b);
  close(f);
  if (n == 0) { errno = ENODATA; return -1; }
  return n;
}

static int child(void *arg) { (void)arg; return 0; }

static long try_unshare(long flags) { return unshare(flags); }
static long try_clone(long flags) {
  static char stack[65536];
  long p = clone(child, stack + sizeof stack, flags | SIGCHLD, NULL);
  if (p > 0) waitpid(p, NULL, 0);
  return p;
}
static long try_clone3(long flags) {
  struct clone_args ca = {.flags = flags, .exit_signal = SIGCHLD};
  long p = syscall(SYS_clone3, &ca, sizeof ca);
  if (p == 0) _exit(0);
  if (p > 0) waitpid(p, NULL, 0);
  return p;
}
// Runs one attempt in a child and brings back its result and errno.
static long in_child(long (*attempt)(long), long flags) {
  int fds[2];
  if (pipe(fds) < 0) return -1;
  pid_t p = fork();
  if (p < 0) return -1;
  if (p == 0) {
    long r = attempt(flags);
    int e = r < 0 ? errno : 0;
    if (write(fds[1], &e, sizeof e) < 0) _exit(1);
    _exit(0);
  }
  close(fds[1]);
  int e = EIO;
  if (read(fds[0], &e, sizeof e) != (long)sizeof e) e = EIO;
  close(fds[0]);
  waitpid(p, NULL, 0);
  errno = e;
  return e ? -1 : 0;
}

int main(void) {
  say("socket-internet", dial("1.1.1.1", 80));
  say("socket-sandbox-port", dial("127.0.0.1", 5050));
  say("socket-neighbour", dial("169.254.169.254", 80));
  say("socket-gateway", dial("10.0.0.1", 80));
  say("socket-netlink", socket(AF_NETLINK, SOCK_RAW, 0));
  say("socket-crypto", socket(AF_ALG, SOCK_SEQPACKET, 0));
  say("socket-vsock", socket(AF_VSOCK, SOCK_STREAM, 0));
  say("socket-packet", socket(AF_PACKET, SOCK_RAW, 0));
  say("write-usr", put("/usr/bin/x"));
  say("write-etc", put("/etc/x"));
  say("write-root", put("/x"));
  say("write-opt", put("/opt/x"));
  say("write-proc-sysrq", put("/proc/sysrq-trigger"));
  say("read-sys", peek("/sys/fs/cgroup/cgroup.procs"));
  say("read-kernel-memory", peek("/proc/kcore"));
  say("read-keys", peek("/proc/keys"));
  say("read-init-environment", peek("/proc/1/environ"));
  say("read-shadow", peek("/etc/shadow"));
  // Each attempt at a namespace is made by a child of its own, so that one that succeeds does not change the rest.
  say("unshare-user", in_child(try_unshare, CLONE_NEWUSER));
  say("unshare-network", in_child(try_unshare, CLONE_NEWNET));
  say("unshare-mount", in_child(try_unshare, CLONE_NEWNS));
  say("unshare-user-network", in_child(try_unshare, CLONE_NEWUSER | CLONE_NEWNET));
  say("clone-user", in_child(try_clone, CLONE_NEWUSER));
  say("clone-user-network", in_child(try_clone, CLONE_NEWUSER | CLONE_NEWNET));
  say("clone3-user", in_child(try_clone3, CLONE_NEWUSER));
  say("clone3-user-network", in_child(try_clone3, CLONE_NEWUSER | CLONE_NEWNET));
  say("setns", setns(open("/proc/1/ns/net", O_RDONLY), 0));
  say("mount", mount("none", "/tmp", "tmpfs", 0, NULL));
  say("umount", umount2("/w", MNT_DETACH));
  say("chroot", chroot("/tmp"));
  say("ptrace", ptrace(PTRACE_ATTACH, 1, NULL, NULL));
  say("io-uring", syscall(SYS_io_uring_setup, 4, NULL));
  say("keyring", syscall(SYS_add_key, "user", "x", "y", 1, -2));
  say("bpf", syscall(SYS_bpf, 0, NULL, 0));
  say("perf", syscall(SYS_perf_event_open, NULL, 0, -1, -1, 0));
  say("kernel-module", syscall(SYS_init_module, NULL, 0, ""));
  say("reboot", syscall(SYS_reboot, 0xfee1dead, 672274793, 0x1234567, NULL));
  // The clock is set to what it already says: were it allowed, nothing would move.
  struct timespec clock_now;
  clock_gettime(CLOCK_REALTIME, &clock_now);
  say("set-time", clock_settime(CLOCK_REALTIME, &clock_now));
  say("set-hostname", sethostname("x", 1));
  say("setuid-root", setuid(0));
  int others = 0;
  DIR *d = opendir("/proc");
  struct dirent *e;
  while (d && (e = readdir(d))) {
    int pid = atoi(e->d_name);
    if (pid > 1 && pid != getpid()) others++;
  }
  printf("other-processes-seen %d\n", others);
  printf("uid %d gid %d pid %d\n", getuid(), getgid(), getpid());
  return 0;
}
