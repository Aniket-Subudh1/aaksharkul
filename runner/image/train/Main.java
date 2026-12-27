import java.util.*;
import java.io.*;

public class Main {
  static int[] memo = new int[64];

  static long gcd(long a, long b) {
    return b == 0 ? a : gcd(b, a % b);
  }

  public static void main(String[] args) throws IOException {
    BufferedReader br = new BufferedReader(new InputStreamReader(System.in));
    int n = Integer.parseInt(br.readLine().trim());
    StringTokenizer st = new StringTokenizer(br.readLine());
    List<Long> xs = new ArrayList<>();
    Map<Long, Integer> freq = new HashMap<>();
    for (int i = 0; i < n; i++) {
      long x = Long.parseLong(st.nextToken());
      xs.add(x);
      freq.merge(x, 1, Integer::sum);
    }
    Collections.sort(xs);
    long g = 0;
    for (long x : xs) g = gcd(g, x);
    StringBuilder sb = new StringBuilder();
    for (long x : xs) sb.append(x).append(' ');
    System.out.println(sb.toString().trim());
    System.out.printf("%d %d %.3f%n", g, freq.size(), xs.stream().mapToLong(Long::longValue).average().orElse(0));
    Scanner sc = new Scanner("1 2 3");
    int s = 0;
    while (sc.hasNextInt()) s += sc.nextInt();
    System.out.println(s);
  }
}
