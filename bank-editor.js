(() => {
  'use strict';

  const letters = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';

  function create({ onBankCreated, onQuestionAdded, requestLocal }) {
    const byId = (id) => document.getElementById(id);
    const ui = {
      dialog: byId('bank-editor-dialog'),
      title: byId('bank-editor-title'),
      target: byId('bank-editor-target'),
      status: byId('bank-editor-status'),
      createForm: byId('create-bank-form'),
      name: byId('bank-draft-name'),
      directory: byId('bank-draft-directory'),
      directories: byId('bank-editor-directories'),
      format: byId('bank-draft-format'),
      createSubmit: byId('create-bank-submit'),
      questionForm: byId('add-question-form'),
      type: byId('question-draft-type'),
      stem: byId('question-draft-stem'),
      options: byId('question-draft-options'),
      addOption: byId('add-question-option'),
      explanation: byId('question-draft-explanation'),
      questionSubmit: byId('save-question-submit'),
    };
    let target = null;
    let choices = [];
    let judgment = null;
    let saving = false;
    let revisionRequest = null;

    function setStatus(message, isError = false) {
      ui.status.hidden = !message;
      ui.status.textContent = message;
      ui.status.classList.toggle('is-error', isError);
    }

    function updateControls() {
      ui.createForm.inert = saving;
      ui.questionForm.inert = saving;
      ui.createSubmit.disabled = saving;
      ui.questionSubmit.disabled = saving || !target?.revision;
    }

    function showEditor(editingQuestion) {
      ui.title.textContent = editingQuestion ? '添加题目' : '新建题库';
      ui.target.hidden = !editingQuestion;
      ui.target.textContent = editingQuestion ? `题库/${target.path}` : '';
      ui.createForm.hidden = editingQuestion;
      ui.questionForm.hidden = !editingQuestion;
      if (!ui.dialog.open) ui.dialog.showModal();
      updateControls();
      (editingQuestion ? ui.stem : ui.name).focus();
    }

    function answerControl(type, checked, accessibleName) {
      const input = document.createElement('input');
      input.className = 'editor-option-answer';
      input.name = 'question-draft-correct';
      input.type = type;
      input.checked = checked;
      input.setAttribute('aria-label', accessibleName);
      return input;
    }

    function renderOptions() {
      ui.options.replaceChildren();
      const isJudgment = ui.type.value === 'true-false';
      ui.addOption.hidden = isJudgment;
      ui.addOption.disabled = choices.length >= letters.length;

      if (isJudgment) {
        for (const [value, labelText] of [[true, '正确'], [false, '错误']]) {
          const label = document.createElement('label');
          label.className = 'editor-option-row editor-judgment-option';
          const input = answerControl('radio', judgment === value, labelText);
          input.value = String(value);
          input.addEventListener('change', () => { judgment = value; });
          label.append(input, labelText);
          ui.options.append(label);
        }
        return;
      }

      const multiple = ui.type.value === 'multiple';
      choices.forEach((choice, index) => {
        const key = letters[index];
        const row = document.createElement('div');
        row.className = 'editor-option-row';

        const label = document.createElement('label');
        label.className = 'editor-option-key';
        const answer = answerControl(multiple ? 'checkbox' : 'radio', choice.correct, `${key} 为正确答案`);
        answer.value = key;
        answer.addEventListener('change', () => {
          if (!multiple) choices.forEach((item) => { item.correct = false; });
          choice.correct = answer.checked;
        });
        label.append(answer, key);

        const text = document.createElement('input');
        text.className = 'editor-option-text';
        text.type = 'text';
        text.required = true;
        text.setAttribute('aria-label', `选项 ${key}`);
        text.value = choice.text;
        text.addEventListener('input', () => { choice.text = text.value; });

        const remove = document.createElement('button');
        remove.className = 'button editor-option-remove';
        remove.type = 'button';
        remove.textContent = '移除';
        remove.setAttribute('aria-label', `移除选项 ${key}`);
        remove.disabled = choices.length <= 2;
        remove.addEventListener('click', () => {
          choices.splice(index, 1);
          renderOptions();
          ui.options.children[Math.min(index, choices.length - 1)].querySelector('.editor-option-text').focus();
        });

        row.append(label, text, remove);
        ui.options.append(row);
      });
    }

    function resetQuestion(keepType = false) {
      const type = ui.type.value;
      ui.questionForm.reset();
      if (keepType) ui.type.value = type;
      judgment = null;
      choices = Array.from({ length: 4 }, () => ({ text: '', correct: false }));
      renderOptions();
    }

    function readQuestion() {
      const type = ui.type.value;
      const record = { question: ui.stem.value, type, explanation: ui.explanation.value };

      if (type === 'true-false') {
        if (judgment === null) throw new Error('请选择正确或错误。');
        record.answer = judgment;
      } else {
        const correct = choices.flatMap((choice, index) => choice.correct ? [letters[index]] : []);
        if (type === 'multiple' && correct.length < 2) throw new Error('多选题至少需要两个正确答案。');
        if (type === 'single' && correct.length !== 1) throw new Error('请选择一个正确答案。');
        record.options = choices.map((choice) => choice.text);
        record.answer = correct;
      }

      const [question] = window.QuestionBank.parse(JSON.stringify([record]), '录入题目.json');
      return question;
    }

    function openCreate() {
      if (saving) return;
      revisionRequest?.abort();
      target = null;
      ui.createForm.reset();
      setStatus('');
      showEditor(false);
    }

    async function openQuestion(file) {
      if (saving) return;
      revisionRequest?.abort();
      const keepDraft = target?.path === file.path && target.conflict;
      if (!keepDraft) resetQuestion();
      const next = { path: file.path, revision: file.revision || '', conflict: Boolean(keepDraft) };
      target = next;
      setStatus(next.revision ? '' : '正在读取题库…');
      showEditor(true);
      if (next.revision) return;

      const controller = new AbortController();
      revisionRequest = controller;
      const timeout = window.setTimeout(() => controller.abort(), 12000);
      try {
        const response = await requestLocal(`/api/bank?path=${encodeURIComponent(next.path)}`, {
          signal: controller.signal,
        });
        const revision = response.headers.get('ETag');
        if (!revision) throw new Error('请重新启动本地刷题服务。');
        const contents = await response.text();
        if (target !== next || !ui.dialog.open) return;
        window.QuestionBank.parse(contents, next.path, { allowEmpty: true });
        next.revision = revision;
        setStatus('');
      } catch (error) {
        if (target !== next || !ui.dialog.open) return;
        const message = controller.signal.aborted ? '读取题库超时，请重新打开添加题目。' : error.message;
        setStatus(message, true);
      } finally {
        window.clearTimeout(timeout);
        if (revisionRequest === controller) revisionRequest = null;
        updateControls();
      }
    }

    async function save(url, data, savingMessage) {
      const controller = new AbortController();
      const timeout = window.setTimeout(() => controller.abort(), 12000);
      saving = true;
      updateControls();
      setStatus(savingMessage);
      try {
        const response = await requestLocal(url, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(data),
          signal: controller.signal,
        });
        return await response.json();
      } catch (error) {
        if (controller.signal.aborted) throw new Error('保存请求超时，请重试。');
        throw error;
      } finally {
        window.clearTimeout(timeout);
        saving = false;
        updateControls();
      }
    }

    ui.createForm.addEventListener('submit', async (event) => {
      event.preventDefault();
      if (saving) return;
      const name = ui.name.value.trim();
      if (!name) {
        setStatus('请输入题库名称。', true);
        ui.name.focus();
        return;
      }

      let file;
      try {
        file = await save('/api/banks', {
          name, directory: ui.directory.value.trim(), format: ui.format.value,
        }, '正在创建题库…');
      } catch (error) {
        setStatus(error.message, true);
        ui.createSubmit.focus();
        return;
      }
      onBankCreated(file);
      openQuestion(file);
    });

    ui.questionForm.addEventListener('submit', async (event) => {
      event.preventDefault();
      if (saving || !target?.revision) return;

      let result;
      try {
        result = await save('/api/banks/question', {
          path: target.path, question: readQuestion(), revision: target.revision,
        }, '正在保存题目…');
      } catch (error) {
        if (error.status === 409) {
          target.revision = '';
          target.conflict = true;
          updateControls();
          setStatus(`${error.message} 请检查题库后重新打开添加窗口，当前草稿会保留。`, true);
        } else {
          setStatus(error.message, true);
          ui.questionSubmit.focus();
        }
        return;
      }

      target.revision = result.revision;
      target.conflict = false;
      resetQuestion(true);
      updateControls();
      setStatus('上一题已保存，可以继续录入。');
      onQuestionAdded(result);
      ui.stem.focus();
    });

    ui.type.addEventListener('change', () => {
      if (ui.type.value === 'single') {
        const selected = choices.find((choice) => choice.correct);
        choices.forEach((choice) => { choice.correct = choice === selected; });
      }
      renderOptions();
    });
    ui.addOption.addEventListener('click', () => {
      if (choices.length >= letters.length) return;
      choices.push({ text: '', correct: false });
      renderOptions();
      ui.options.lastElementChild.querySelector('.editor-option-text').focus();
    });

    for (const button of ui.dialog.querySelectorAll('[data-close-bank-editor]')) {
      button.addEventListener('click', () => { if (!saving) ui.dialog.close(); });
    }
    ui.dialog.addEventListener('cancel', (event) => { if (saving) event.preventDefault(); });
    ui.dialog.addEventListener('close', () => { if (!ui.dialog.open) revisionRequest?.abort(); });

    function setDirectories(paths) {
      ui.directories.replaceChildren(...paths.map((path) => {
        const option = document.createElement('option');
        option.value = path;
        return option;
      }));
    }

    return { openCreate, openQuestion, setDirectories };
  }

  window.BankEditor = { create };
})();
