/** What an assistant is told about the tools, and what it hears when this program has a fault. */
import { Client, InMemoryTransport } from "@modelcontextprotocol/client";
import { describe, expect, test } from "vitest";
import type { Answers } from "../src/answers.ts";
import { NAMES } from "../src/places.ts";
import { createServer } from "../src/server.ts";
import { Tell } from "../src/tell.ts";
import { later } from "./support/setup.ts";

async function connected(answers: Partial<Answers> = {}): Promise<Client> {
  const [here, there] = InMemoryTransport.createLinkedPair();
  await createServer(answers as Answers).connect(there);
  const client = new Client({ name: "test", version: "1" });
  await client.connect(here);
  later(() => client.close());
  return client;
}

describe("the tools", () => {
  test("each says what it's for, and for which places and plants", async () => {
    const client = await connected();
    expect(client.getServerVersion()).toMatchObject({ name: "fi-pollen-mcp-app", title: "Pollen in Finland (unofficial)" });
    const { tools } = await client.listTools();
    const said = Object.fromEntries(tools.map((t) => [t.name, t]));
    expect(tools.map((t) => t.title)).toEqual(["Pollen now", "Pine and spruce", "When it usually starts"]);
    expect(said["pollen_now"]!.description).toContain("birch, alder, hazel, grass, mugwort and ragweed");
    expect(said["pollen_conifers"]!.description).toContain("Whether pine is in the air");
    expect(said["pollen_usual_season"]!.description).toContain("Not what is now");
    for (const name of ["pollen_now", "pollen_conifers"]) {
      const { place, latitude } = said[name]!.inputSchema.properties as unknown as Record<string, { description: string }>;
      expect(place!.description).toBe(`One of ${NAMES.join(", ")}, also in Swedish`);
      expect(latitude!.description).toContain("any other place in Finland, with longitude");
    }
    expect(JSON.stringify(said["pollen_usual_season"]!.inputSchema)).toContain("Without it, all of them");
  });

  test("a fault of this program is one, and its words stay here: they could hold what was asked", async () => {
    const failing = (err: Error) => connected({ now: () => Promise.reject(err) }).then((client) => client.callTool({ name: "pollen_now", arguments: { place: "Helsinki" } }));
    expect(await failing(new TypeError("Helsinki is undefined"))).toMatchObject({ isError: true, content: [{ type: "text", text: "Something in this program went wrong." }] });
    expect(await failing(new Tell("Try again."))).toMatchObject({ isError: true, content: [{ type: "text", text: "Try again." }] });
  });
});
