// Mehmet Mert Seyhan, 2300007247
import { join, resolve } from "node:path";

export const MAX_ATTACHMENT_BYTES = 1_000_000;
export const attachmentTypes = ["image/png", "image/jpeg"] as const;
export type AttachmentType = typeof attachmentTypes[number];

export class AttachmentStore {
  readonly directory: string;

  constructor(directory: string) {
    this.directory = resolve(directory);
  }

  private path(name: string): string {
    if (
      !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\.(png|jpg)$/
        .test(name)
    ) {
      throw new Deno.errors.NotFound("Attachment not found");
    }
    return join(this.directory, name);
  }

  async save(file: File, type: AttachmentType): Promise<string> {
    const name = `${crypto.randomUUID()}.${type === "image/png" ? "png" : "jpg"}`;
    await Deno.mkdir(this.directory, { recursive: true });
    await Deno.writeFile(this.path(name), new Uint8Array(await file.arrayBuffer()), {
      createNew: true,
    });
    return name;
  }

  async read(name: string) {
    const bytes = await Deno.readFile(this.path(name));
    const type: AttachmentType = name.endsWith(".png") ? "image/png" : "image/jpeg";
    return { bytes, type };
  }

  async remove(name: string) {
    try {
      await Deno.remove(this.path(name));
    } catch (error) {
      if (!(error instanceof Deno.errors.NotFound)) throw error;
    }
  }
}
