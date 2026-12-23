import type { IntegrationTemplate } from "@memegen/shared";
import type { FilesCompleteUploadExternalResponse, WebClient } from "@slack/web-api";
import { MemegenError, type MemegenClient } from "./memegen.ts";

export class TemplatePreviews {
  private readonly loads = new Map<string, Promise<string | null>>();
  private readonly owned = new Set<string>();
  private closed = false;
  private closing?: Promise<void>;
  private readonly memegen: Pick<MemegenClient, "preview">;
  private readonly slack: Pick<WebClient, "files">;

  constructor(memegen: Pick<MemegenClient, "preview">, slack: Pick<WebClient, "files">) {
    this.memegen = memegen; this.slack = slack;
  }

  load(template: IntegrationTemplate): Promise<string | null> {
    if (this.closed) return Promise.resolve(null);
    let pending = this.loads.get(template.imageUrl);
    if (!pending) {
      pending = this.upload(template);
      this.loads.set(template.imageUrl, pending);
    }
    return pending;
  }

  private async upload(template: IntegrationTemplate): Promise<string | null> {
    try {
      const media = await this.memegen.preview(template);
      if (!media || this.closed) return null;
      const response = await this.slack.files.uploadV2({ file: media.data, filename: media.filename, title: template.name });
      // uploadV2 returns completeUploadExternal results, each containing its own files array.
      const completions: FilesCompleteUploadExternalResponse[] = "files" in response && Array.isArray(response.files) ? response.files : [];
      let valid = response.ok === true && completions.length === 1;
      let id: string | null = null;
      for (const completion of completions) {
        const files = Array.isArray(completion?.files) ? completion.files : [];
        valid &&= completion?.ok === true && files.length === 1;
        for (const file of files) {
          if (typeof file?.id === "string" && file.id.length > 0) { this.owned.add(file.id); id = file.id; }
          else valid = false;
        }
      }
      if (!valid || !id) throw new Error("Missing uploaded preview.");
      return this.closed ? null : id;
    } catch (error) {
      if (error instanceof MemegenError) throw error;
      throw new Error("Could not upload the template preview to Slack.");
    }
  }

  close(): Promise<void> {
    if (this.closing) return this.closing;
    this.closed = true;
    this.closing = (async () => {
      // Freeze new loads first, then wait for every upload to reveal its owned file IDs.
      await Promise.allSettled(this.loads.values());
      this.loads.clear();
      const deleted = await Promise.allSettled([...this.owned].map(async file => {
        const response = await this.slack.files.delete({ file });
        if (!response.ok) throw new Error("Could not delete the template preview from Slack.");
        this.owned.delete(file);
      }));
      if (deleted.some(result => result.status === "rejected")) throw new Error("Could not delete all template previews from Slack.");
    })();
    return this.closing;
  }
}
