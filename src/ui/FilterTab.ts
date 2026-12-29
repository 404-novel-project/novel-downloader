import {
  computed,
  defineComponent,
  inject,
  onMounted,
  provide,
  ref,
  watch,
} from "vue";
import { createStyle } from "../lib/dom";
import ChapterList from "./ChapterList";
import FilterTabCss from "./FilterTab.css";
import FilterTabHtml from "./FilterTab.html";
import {
  filterOptionDict,
  getFunctionBody,
  type FilterSetting as filterSettingGlobal,
} from "./chapterFilter";

export {
  filterOptionDict,
  getFilterFunction,
  getFunctionBody,
} from "./chapterFilter";
export type { FilterSetting } from "./chapterFilter";

export default defineComponent({
  components: { "chapter-list": ChapterList },
  emits: ["filterupdate"],
  setup(props, { emit }) {
    const arg = ref("");
    const hiddenBad = ref(false);
    const filterType = ref("null");
    const filterOptionList = Object.entries(filterOptionDict);
    const functionBody = computed(() =>
      getFunctionBody(filterOptionDict[filterType.value].raw),
    );
    const filterDescription = computed(
      () => filterOptionDict[filterType.value].description,
    );
    const filterSetting = computed<filterSettingGlobal>(() => ({
      arg: arg.value,
      hiddenBad: hiddenBad.value,
      filterType: filterType.value,
      functionBody: functionBody.value,
    }));
    provide("filterSetting", filterSetting);
    watch(
      filterSetting,
      () => {
        emit("filterupdate", filterSetting.value);
      },
      { deep: true },
    );

    const getFilterSetting = inject("getFilterSetting") as () =>
      filterSettingGlobal | undefined;
    onMounted(() => {
      const previousSetting = getFilterSetting?.();
      if (previousSetting) {
        arg.value = previousSetting.arg;
        hiddenBad.value = previousSetting.hiddenBad;
        filterType.value = previousSetting.filterType;
      }
    });

    return {
      arg,
      hiddenBad,
      filterType,
      filterOptionList,
      functionBody,
      filterDescription,
    };
  },
  template: FilterTabHtml,
});
export const style = createStyle(FilterTabCss);
