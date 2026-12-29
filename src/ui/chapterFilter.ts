import type { Chapter } from "../main/Chapter";

interface FilterOption {
  raw: (arg: string) => ((chapter: Chapter) => boolean) | undefined;
  description: string;
  abbreviation: string;
}

interface FilterOptionDict {
  [index: string]: FilterOption;
}

export const filterOptionDict: FilterOptionDict = {
  null: {
    raw: () => {
      return () => true;
    },
    description: "<p>不应用任何过滤器（默认）</p>",
    abbreviation: "无",
  },
  number: {
    raw: (arg: string) => {
      function characterCheck() {
        return /^[\s\d\-,，]+$/.test(arg);
      }

      function match(s: string, n: number) {
        switch (true) {
          case /^\d+$/.test(s): {
            const m = /^\d+$/.exec(s);
            if (m) {
              return parseInt(m[0], 10) === n;
            }
            return false;
          }
          case /^\d+-\d+$/.test(s): {
            const m = s.split("-").map(Number);
            return n >= m[0] && n <= m[1];
          }
          case /^\d+-$/.test(s): {
            const m = /^(\d+)-$/.exec(s);
            return m ? n >= Number(m[1]) : false;
          }
          case /^-\d+$/.test(s): {
            const m = /^-(\d+)$/.exec(s);
            return m ? n <= Number(m[1]) : false;
          }
          default:
            return false;
        }
      }

      if (!characterCheck()) {
        return;
      }

      return (chapter: Chapter) => {
        const n = chapter.chapterNumber;
        const ss = arg.split(/[,，]/).map((s) => s.replace(/\s/g, "").trim());
        return ss.some((s) => match(s, n));
      };
    },
    description:
      "<p>基于章节序号过滤，章节序号可通过章节标题悬停查看。</p><p>支持以下格式：13, 1-5, 2-, -89。可通过逗号（,）使用多个表达式。</p>",
    abbreviation: "章节序号",
  },
  baseOnString: {
    raw: (arg: string) => {
      return (chapter: Chapter) => {
        return (chapter && chapter.chapterName?.includes(arg)) || false;
      };
    },
    description: "<p>过滤出所有包含过滤条件字符的章节</p>",
    abbreviation: "章节标题",
  },
};

export function getFunctionBody(fn: FilterOption["raw"]) {
  return `return (${fn.toString()})(arg)`;
}

export function getFilterFunction(arg: string, functionBody: string) {
  const filterFunctionFactor = new Function("arg", functionBody);
  const filterFunction = filterFunctionFactor(arg);
  if (typeof filterFunction === "function") {
    return filterFunction as (chapter: Chapter) => boolean;
  }
  return undefined;
}

export interface FilterSetting {
  arg: string;
  hiddenBad: boolean;
  filterType: string;
  functionBody: string;
}
