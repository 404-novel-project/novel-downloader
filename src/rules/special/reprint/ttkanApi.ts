export function buildTtkanChapterUrl(
  host: string,
  novelId: string,
  chapterId: number | string
): string {
  return `https://${host}/novel/pagea/${novelId}_${chapterId}.html`;
}
