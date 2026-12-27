package aot;

import java.io.BufferedReader;
import java.io.InputStreamReader;
import java.io.PrintWriter;
import java.math.BigInteger;
import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.PriorityQueue;
import java.util.Scanner;
import java.util.StringTokenizer;
import java.util.TreeMap;
import java.util.stream.Collectors;
import java.util.stream.IntStream;

// What a learner's program usually touches, run once while the image is built so that the JDK's
// classes for it are already loaded and linked when a program starts.
public class Train {
  public static void main(String[] args) throws Exception {
    BufferedReader in = new BufferedReader(new InputStreamReader(System.in));
    StringTokenizer st = new StringTokenizer(in.readLine());
    int n = Integer.parseInt(st.nextToken());
    Scanner sc = new Scanner(in);
    long[] a = new long[n];
    for (int i = 0; i < n; i++) a[i] = sc.nextLong();
    Arrays.sort(a);
    List<Long> list = new ArrayList<>();
    Map<Long, Integer> count = new HashMap<>();
    TreeMap<Long, Integer> tree = new TreeMap<>();
    HashSet<Long> seen = new HashSet<>();
    ArrayDeque<Long> deque = new ArrayDeque<>();
    PriorityQueue<Long> heap = new PriorityQueue<>(Collections.reverseOrder());
    for (long x : a) {
      list.add(x);
      count.merge(x, 1, Integer::sum);
      tree.merge(x, 1, Integer::sum);
      seen.add(x);
      deque.addLast(x);
      heap.add(x);
    }
    Collections.sort(list, (x, y) -> Long.compare(y, x));
    StringBuilder sb = new StringBuilder();
    sb.append(String.format("%d %.2f%n", list.size(), list.stream().mapToLong(Long::longValue).average().orElse(0)));
    sb.append(IntStream.range(0, n).mapToObj(i -> Long.toString(a[i])).collect(Collectors.joining(" "))).append('\n');
    sb.append(BigInteger.valueOf(a[n - 1]).pow(3)).append(' ').append(Math.sqrt(a[0])).append('\n');
    sb.append(tree.firstKey()).append(' ').append(heap.peek()).append(' ').append(deque.peekFirst()).append(' ').append(seen.size());
    String text = sb.toString();
    char[] chars = text.toCharArray();
    Arrays.sort(chars);
    PrintWriter out = new PrintWriter(System.out);
    out.println(text);
    out.printf("%s %d%n", text.toUpperCase().substring(0, 3), text.split(" ").length);
    out.flush();
    System.out.println(new String(chars).trim().length());
  }
}
