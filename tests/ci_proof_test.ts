// Mehmet Mert Seyhan, 2300007247
import { assertEquals } from "@std/assert";

// Intentional failure for the assignment's red CI run. Fix the expected value to 2.
Deno.test("CI detects a failing test", () => {
  assertEquals(1 + 1, 3);
});
