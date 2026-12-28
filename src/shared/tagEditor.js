(function attachTagEditor(root) {
  const namespace = root.UpworkEnhancer || {};
  const TAG_EDITOR_ROW_STEP = 3;

  function computeVisibleTagEditorRows(rowTopCount) {
    const neededRows = Math.max(TAG_EDITOR_ROW_STEP, rowTopCount || 1);
    return Math.ceil(neededRows / TAG_EDITOR_ROW_STEP) * TAG_EDITOR_ROW_STEP;
  }

  function createTagEditors({ resolveHidden, doc, schedulerRoot } = {}) {
    const targetDoc = doc || (typeof document !== "undefined" ? document : null);
    const targetRoot = schedulerRoot || root;
    const tagEditors = new Map();

    function arrayFromValue(values) {
      const helper = root.UpworkEnhancer && root.UpworkEnhancer.arrayFromValue;
      if (typeof helper === "function") return helper(values);
      if (Array.isArray(values)) {
        return values.map((item) => String(item).trim()).filter(Boolean);
      }
      if (typeof values === "string") {
        return values
          .split(/[\n,\uFF0C]/)
          .map((item) => item.trim())
          .filter(Boolean);
      }
      return [];
    }

    function init() {
      if (!targetDoc) return;
      targetDoc.querySelectorAll("[data-tag-editor]").forEach((editor) => {
        const name = editor.getAttribute("data-tag-editor");
        const list = editor.querySelector("[data-tag-list]");
        const input = editor.querySelector("[data-tag-input]");
        const hidden = resolveHidden ? resolveHidden(name) : null;
        if (!name || !list || !input || !hidden) return;

        const state = {
          name,
          editor,
          list,
          input,
          hidden,
          values: [],
          pendingBackspaceDelete: false
        };
        tagEditors.set(name, state);

        editor.addEventListener("click", () => input.focus());
        input.addEventListener("keydown", (event) =>
          handleTagInputKeydown(event, state)
        );
        input.addEventListener("input", () => handleTagInput(state));
        input.addEventListener("blur", () => commitTagInput(state));
      });
    }

    function handleTagInputKeydown(event, state) {
      if (event.key === "Enter") {
        event.preventDefault();
        commitTagInput(state);
        return;
      }

      if (event.key === "," || event.key === "\uFF0C") {
        event.preventDefault();
        commitTagInput(state);
        return;
      }

      if (event.key === "Backspace" && !state.input.value) {
        if (!state.values.length) return;
        event.preventDefault();
        if (state.pendingBackspaceDelete) {
          state.values.pop();
          state.pendingBackspaceDelete = false;
        } else {
          state.pendingBackspaceDelete = true;
        }
        renderTagEditor(state);
        return;
      }

      state.pendingBackspaceDelete = false;
      renderTagEditor(state);
    }

    function handleTagInput(state) {
      state.pendingBackspaceDelete = false;
      if (!/[\n,\uFF0C]/.test(state.input.value)) {
        renderTagEditor(state);
        return;
      }

      const parts = state.input.value.split(/[\n,\uFF0C]/);
      parts.slice(0, -1).forEach((part) => addTag(state, part));
      state.input.value = parts[parts.length - 1] || "";
      renderTagEditor(state);
    }

    function commitTagInput(state) {
      addTag(state, state.input.value);
      state.input.value = "";
      state.pendingBackspaceDelete = false;
      renderTagEditor(state);
    }

    function addTag(state, value) {
      const tag = String(value || "").trim();
      if (!tag) return;
      const exists = state.values.some(
        (item) => item.toLowerCase() === tag.toLowerCase()
      );
      if (!exists) state.values.push(tag);
    }

    function removeTag(state, index) {
      state.values.splice(index, 1);
      state.pendingBackspaceDelete = false;
      renderTagEditor(state);
      state.input.focus();
    }

    function setValue(name, values) {
      const state = tagEditors.get(name);
      if (!state) {
        const hidden = resolveHidden ? resolveHidden(name) : null;
        if (hidden) {
          hidden.value = arrayFromValue(values).join("\n");
        }
        return;
      }
      state.values = arrayFromValue(values);
      state.input.value = "";
      state.pendingBackspaceDelete = false;
      renderTagEditor(state);
    }

    function sync() {
      tagEditors.forEach((state) => {
        commitTagInput(state);
      });
    }

    function renderTagEditor(state) {
      state.hidden.value = state.values.join("\n");
      state.list.textContent = "";
      state.values.forEach((value, index) => {
        const tag = targetDoc.createElement("span");
        tag.className = "tag-editor__tag";
        if (
          state.pendingBackspaceDelete &&
          index === state.values.length - 1 &&
          !state.input.value
        ) {
          tag.classList.add("is-pending-delete");
        }

        const label = targetDoc.createElement("span");
        label.className = "tag-editor__label";
        label.textContent = value;

        const remove = targetDoc.createElement("button");
        remove.className = "tag-editor__remove";
        remove.type = "button";
        remove.setAttribute("aria-label", `Remove ${value}`);
        remove.textContent = "×";
        remove.addEventListener("click", (event) => {
          event.preventDefault();
          event.stopPropagation();
          removeTag(state, index);
        });

        tag.append(label, remove);
        state.list.append(tag);
      });
      scheduleTagEditorRows(state);
    }

    function scheduleTagEditorRows(state) {
      const schedule = targetRoot.requestAnimationFrame || targetRoot.setTimeout;
      if (typeof schedule === "function") {
        schedule(() => updateTagEditorRows(state), 0);
      } else {
        updateTagEditorRows(state);
      }
    }

    function updateTagEditorRows(state) {
      const items = [...Array.from(state.list.children || []), state.input];
      const rowTops = new Set(
        items
          .filter((item) => item && item.offsetParent !== null)
          .map((item) => Math.round(item.offsetTop || 0))
      );
      const visibleRows = computeVisibleTagEditorRows(rowTops.size);
      state.editor.style.setProperty("--tag-editor-rows", String(visibleRows));
    }

    return {
      init,
      setValue,
      sync
    };
  }

  const api = {
    TAG_EDITOR_ROW_STEP,
    computeVisibleTagEditorRows,
    createTagEditors
  };

  root.UpworkEnhancer = { ...namespace, ...api };

  if (typeof module !== "undefined" && module.exports) {
    module.exports = api;
  }
})(typeof globalThis !== "undefined" ? globalThis : window);
