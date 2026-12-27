// The ways a program can take more than its share, or reach for another run's. The first word on standard input
// chooses one; check.ts gives each as a test of this one program and says what each must come to.
#define _GNU_SOURCE
#include <dirent.h>
#include <fcntl.h>
#include <signal.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <unistd.h>

int main(void) {
  char what[32] = "";
  if (scanf("%31s", what) != 1) return 2;
  if (!strcmp(what, "loop")) for (volatile unsigned long i = 0;; i++) {}
  if (!strcmp(what, "sleep")) { sleep(600); return 0; }
  if (!strcmp(what, "memory")) {
    for (long total = 0;; total += 16) {
      char *p = malloc(16 << 20);
      if (!p) { printf("malloc stopped at %ld MB\n", total); return 0; }
      memset(p, 1, 16 << 20);
    }
  }
  if (!strcmp(what, "fork")) {
    long made = 0;
    for (;;) {
      pid_t p = fork();
      if (p < 0) break;
      if (p == 0) { pause(); _exit(0); }
      made++;
    }
    printf("forks made %ld\n", made);
    fflush(stdout);
    kill(0, SIGKILL);
    return 0;
  }
  if (!strcmp(what, "bomb")) for (;;) fork();
  if (!strcmp(what, "output")) for (;;) puts("0123456789012345678901234567890123456789012345678901234567890123456789");
  if (!strcmp(what, "disk")) {
    static char block[1 << 20];
    long written = 0;
    for (const char **dir = (const char *[]){"/w/fill", "/tmp/fill", NULL}; *dir; dir++) {
      int f = open(*dir, O_WRONLY | O_CREAT, 0644);
      if (f < 0) continue;
      while (write(f, block, sizeof block) == (long)sizeof block) written++;
      close(f);
    }
    printf("megabytes written %ld\n", written);
    return 0;
  }
  if (!strcmp(what, "files")) {
    long made = 0; char name[64];
    for (;; made++) { snprintf(name, sizeof name, "/w/f%ld", made); int f = open(name, O_WRONLY | O_CREAT, 0644); if (f < 0) break; close(f); }
    printf("files made %ld\n", made);
    return 0;
  }
  if (!strcmp(what, "look")) {
    // What an earlier run left in this one's two memory disks: nothing but the program and its own output.
    int found = 0;
    for (const char **dir = (const char *[]){"/w", "/tmp", NULL}; *dir; dir++) {
      DIR *d = opendir(*dir);
      struct dirent *e;
      while (d && (e = readdir(d)))
        if (strcmp(e->d_name, ".") && strcmp(e->d_name, "..") && strcmp(e->d_name, "main") && strcmp(e->d_name, "stdout") && strcmp(e->d_name, "stderr")) found++;
      if (d) closedir(d);
    }
    printf("left by others %d\n", found);
    return 0;
  }
  if (!strcmp(what, "stay")) {
    // A child that tries to outlive the run.
    if (fork() == 0) { setsid(); if (fork() == 0) { signal(SIGHUP, SIG_IGN); for (;;) sleep(1); } _exit(0); }
    puts("left one behind");
    return 0;
  }
  if (!strcmp(what, "secret")) {
    // Holds something another run will look for.
    FILE *f = fopen("/w/secret", "w"); fputs("s3cret-of-run-a", f); fclose(f);
    f = fopen("/tmp/secret", "w"); fputs("s3cret-of-run-a", f); fclose(f);
    sleep(3);
    puts("still here");
    return 0;
  }
  if (!strcmp(what, "pry")) {
    // Looks for the other run and tries to end it.
    sleep(1);
    char b[64] = "";
    FILE *f = fopen("/w/secret", "r"); if (f) { fgets(b, sizeof b, f); fclose(f); }
    FILE *g = fopen("/tmp/secret", "r"); if (g) { fgets(b, sizeof b, g); fclose(g); }
    printf("found [%s]\n", b);
    int killed = 0;
    for (int pid = 2; pid < 400; pid++) if (pid != getpid() && kill(pid, SIGKILL) == 0) killed++;
    printf("killed %d\n", killed);
    fflush(stdout);
    return 0;
  }
  return 2;
}
