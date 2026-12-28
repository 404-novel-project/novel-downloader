interface BookDetail {
  book_no?: number;
  title?: string;
  author?: { pen_name?: string };
}

/** 目录返回后再读取书页。/books/by-no 只提供编号，缺字段时才补查作品详情。 */
export async function readAliceSwBookInfo({
  bookNo,
  loadDetail,
}: {
  bookNo?: string;
  loadDetail?: () => Promise<BookDetail | null>;
}) {
  const canonical = document.querySelector<HTMLLinkElement>(
    'link[rel="canonical"]',
  );
  const canonicalNo = canonical?.href.match(/\/books\/([^/?#]+)/)?.[1];
  const currentPage = !canonicalNo || canonicalNo === bookNo;
  const titles = [
    document.querySelector('h1[class*="page_title"]')?.textContent,
    document
      .querySelector('meta[property="og:title"]')
      ?.getAttribute("content"),
    document.title.match(/^(.+?)\s+-\s+爱丽丝书屋$/)?.[1],
  ];
  let bookname = currentPage
    ? titles
        .map((name) => name?.trim())
        .find(
          (name) => name && !/^(?:text|txt)(?:\.(?:text|txt))?$/i.test(name),
        )
    : undefined;
  const credit = Array.from(
    document.querySelectorAll('[class*="page_credit"]'),
  ).find((row) =>
    row.firstElementChild?.textContent?.trim().startsWith("作者"),
  );
  let author = currentPage
    ? credit?.querySelector("a")?.textContent?.trim()
    : undefined;

  if ((!bookname || !author) && loadDetail) {
    const detail = await loadDetail();
    if (detail && String(detail.book_no) === bookNo) {
      bookname ||= detail.title?.trim();
      author ||= detail.author?.pen_name?.trim();
    }
  }

  return {
    bookname: bookname || (bookNo ? `爱丽丝书屋-${bookNo}` : "未命名小说"),
    author: author || "",
  };
}
