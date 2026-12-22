import { PageHeader, Stack } from "@memegen/ui";
import notFoundImage from "../assets/not-found.png";

export function NotFound() {
  return (
    <Stack align="center" gap="lg" className="not-found-page" data-testid="not-found-page">
      <img
        src={notFoundImage}
        alt="A frustrated stick figure staring at a computer"
        width={1568}
        height={906}
        className="not-found-image"
        data-testid="not-found-image"
      />
      <PageHeader title="Page not found" data-testid="not-found-title" />
    </Stack>
  );
}
