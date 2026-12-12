(() => {
  'use strict';

  const bank = window.QuestionBank;
  const byId = (id) => document.getElementById(id);
  const ui = {
    bankName: byId('bank-name'),
    bankSource: byId('bank-source'),
    bankMeta: byId('bank-meta'),
    libraryStatus: byId('import-status'),
    bankPicker: byId('bank-picker-view'),
    mistakesView: byId('mistakes-view'),
    practiceView: byId('practice-view'),
    workspaceNav: byId('workspace-nav'),
    settings: byId('settings-section'),
    backToBanks: byId('back-to-banks'),
    backToBanksLabel: byId('back-to-banks-label'),
    openBankEditor: byId('open-bank-editor'),
    openMistakes: byId('open-mistakes'),
    showBanks: byId('show-banks'),
    mistakesTitle: byId('mistakes-title'),
    mistakesThreshold: byId('mistakes-threshold'),
    mistakeFilters: [...byId('mistake-filters').querySelectorAll('button')],
    mistakesHeading: byId('mistakes-list-heading'),
    mistakesDescription: byId('mistakes-description'),
    reviewAllMistakes: byId('review-all-mistakes'),
    mistakesCount: byId('mistakes-count'),
    mistakesStatus: byId('mistakes-status'),
    mistakesEmpty: byId('mistakes-empty'),
    mistakesEmptyTitle: byId('mistakes-empty-title'),
    mistakesEmptyDescription: byId('mistakes-empty-description'),
    mistakesList: byId('mistakes-list'),
    folderCount: byId('folder-count'),
    bankList: byId('bank-list'),
    bankEmpty: byId('bank-empty'),
    bankEmptyTitle: byId('bank-empty-title'),
    bankEmptyDescription: byId('bank-empty-description'),
    pickerTitle: byId('picker-title'),
    bankCategories: byId('bank-categories'),
    questionSearchForm: byId('question-search-form'),
    questionSearchInput: byId('question-search-input'),
    clearQuestionSearch: byId('clear-question-search'),
    questionSearchResults: byId('question-search-results'),
    questionSearchCount: byId('question-search-count'),
    questionSearchStatus: byId('question-search-status'),
    questionSearchList: byId('question-search-list'),
    moreQuestionSearch: byId('more-question-search'),
    autoNext: byId('auto-next'),
    shuffleOptions: byId('shuffle-options'),
    shuffleQuestions: byId('shuffle-questions'),
    reset: byId('reset-quiz'),
    progressCount: byId('progress-count'),
    progress: byId('quiz-progress'),
    openQuestionMap: byId('open-question-map'),
    questionMapDialog: byId('question-map-dialog'),
    questionMapPosition: byId('question-map-position'),
    questionMapCorrect: byId('question-map-correct'),
    questionMapIncorrect: byId('question-map-incorrect'),
    questionMapUnanswered: byId('question-map-unanswered'),
    questionMapList: byId('question-map-list'),
    closeQuestionMap: byId('close-question-map'),
    questionView: byId('question-view'),
    questionType: byId('question-type'),
    questionPosition: byId('question-position'),
    questionTitle: byId('question-title'),
    questionHint: byId('question-hint'),
    questionSource: byId('question-source'),
    mistakeStreak: byId('mistake-streak'),
    form: byId('answer-form'),
    options: byId('options'),
    submit: byId('submit-answer'),
    submitLabel: byId('submit-answer-label'),
    attemptSaveStatus: byId('attempt-save-status'),
    feedback: byId('feedback'),
    feedbackTitle: byId('feedback-title'),
    feedbackAnswer: byId('feedback-answer'),
    feedbackExplanation: byId('feedback-explanation'),
    feedbackExplanationStatus: byId('feedback-explanation-status'),
    feedbackAnswerCorrectionStatus: byId('feedback-answer-correction-status'),
    editExplanation: byId('edit-explanation'),
    editAnswer: byId('edit-answer'),
    mistakeFeedback: byId('mistake-feedback'),
    explanationDialog: byId('explanation-dialog'),
    explanationDialogTitle: byId('explanation-dialog-title'),
    explanationTarget: byId('explanation-target'),
    explanationForm: byId('explanation-form'),
    explanationDraft: byId('explanation-draft'),
    explanationStatus: byId('explanation-status'),
    saveExplanation: byId('save-explanation'),
    cancelExplanation: byId('cancel-explanation'),
    answerCorrectionDialog: byId('answer-correction-dialog'),
    answerCorrectionTarget: byId('answer-correction-target'),
    answerCorrectionStatus: byId('answer-correction-status'),
    answerCorrectionForm: byId('answer-correction-form'),
    answerCorrectionOptions: byId('answer-correction-options'),
    saveAnswerCorrection: byId('save-answer-correction'),
    cancelAnswerCorrection: byId('cancel-answer-correction'),
    quickResult: byId('quick-result'),
    quickAnswer: byId('quick-answer'),
    quickMistakeFeedback: byId('quick-mistake-feedback'),
    previous: byId('prev-question'),
    next: byId('next-question'),
    summary: byId('summary-view'),
    summaryIcon: byId('summary-icon'),
    summaryTitle: byId('summary-title'),
    summaryScore: byId('summary-score'),
    summaryDetail: byId('summary-detail'),
    summaryRestart: byId('summary-restart'),
    summaryReview: byId('summary-review'),
  };

  const SETTINGS_KEY = 'zhuti.settings';
  const SEARCH_BATCH_SIZE = 6;
  const SEARCH_PAGE_SIZE = 60;
  const letters = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
  const fileSorter = new Intl.Collator('zh-CN', { numeric: true, sensitivity: 'base' });
  const bankCategoryExpansion = new Map();
  const mistakeCategoryExpansion = new Map();
  const mistakeLabels = Object.fromEntries(ui.mistakeFilters.map((button) =>
    [button.dataset.scope, button.querySelector('span').textContent]));
  let bankQuestions = [];
  let questions = [];
  let attempts = [];
  let currentIndex = 0;
  let answeredCount = 0;
  let requestSequence = 0;
  let workspace = 'banks';
  let practice = null;
  let practiceReloading = false;
  let mistakeThreshold = 2;
  let mistakeFilter = 'pending';
  let explanationEdit = null;
  let conflictedExplanation = null;
  let answerCorrection = null;
  let conflictedAnswerCorrection = null;
  let questionSearch = null;

  function loadSettings() {
    try {
      const settings = JSON.parse(window.localStorage.getItem(SETTINGS_KEY));
      ui.autoNext.checked = settings?.autoNext === true;
      ui.shuffleOptions.checked = settings?.shuffle === true;
      ui.shuffleQuestions.checked = settings?.shuffleQuestions === true;
    } catch {
      // Practice remains usable when browser storage is unavailable.
    }
  }

  function saveSettings() {
    try {
      window.localStorage.setItem(SETTINGS_KEY, JSON.stringify({
        autoNext: ui.autoNext.checked,
        shuffle: ui.shuffleOptions.checked,
        shuffleQuestions: ui.shuffleQuestions.checked,
      }));
    } catch {
      // The switches still apply for the lifetime of the page.
    }
  }

  function createOrder(length, shouldShuffle) {
    const order = Array.from({ length }, (_, index) => index);
    if (!shouldShuffle || length < 2) return order;

    for (let index = order.length - 1; index > 0; index -= 1) {
      const otherIndex = Math.floor(Math.random() * (index + 1));
      [order[index], order[otherIndex]] = [order[otherIndex], order[index]];
    }

    if (order.every((originalIndex, index) => originalIndex === index)) {
      [order[0], order[1]] = [order[1], order[0]];
    }
    return order;
  }

  function renderProgress() {
    ui.progress.max = questions.length;
    ui.progress.value = answeredCount;
    ui.progressCount.textContent = `${answeredCount} / ${questions.length} 已作答`;
  }

  function renderOptions(question, attempt) {
    const isTrueFalse = question.type === 'true-false';
    const hasMultipleSelections = attempt.submitted && attempt.selection.size > 1;
    attempt.order ??= createOrder(question.options.length, !isTrueFalse && ui.shuffleOptions.checked);
    ui.options.classList.toggle('is-true-false', isTrueFalse);
    const options = document.createDocumentFragment();

    attempt.order.forEach((originalIndex, displayIndex) => {
      const label = document.createElement('label');
      const input = document.createElement('input');
      const option = document.createElement('span');
      const indicator = document.createElement('span');

      label.className = 'option';
      input.type = question.correct.length > 1 || hasMultipleSelections ? 'checkbox' : 'radio';
      input.name = 'answer';
      input.value = String(originalIndex);
      input.checked = attempt.selection.has(originalIndex);
      input.disabled = attempt.submitted || Boolean(attempt.submission) || practiceReloading;
      option.className = 'option-text';
      option.textContent = question.options[originalIndex];
      indicator.className = 'option-indicator';
      indicator.setAttribute('aria-hidden', 'true');

      if (attempt.submitted) {
        if (question.correct.includes(originalIndex)) {
          label.classList.add('is-correct');
        } else if (input.checked) {
          label.classList.add('is-incorrect');
        }
      }

      label.append(input);
      if (!isTrueFalse) {
        const letter = document.createElement('span');
        letter.className = 'option-letter';
        letter.textContent = letters[displayIndex];
        label.append(letter);
      }
      label.append(option, indicator);
      options.append(label);
    });

    ui.options.replaceChildren(options);
  }

  function renderFeedback(question, attempt) {
    ui.feedback.hidden = !attempt.submitted;
    if (!attempt.submitted) return;

    ui.feedback.classList.toggle('is-correct', attempt.isCorrect);
    ui.feedback.classList.toggle('is-incorrect', !attempt.isCorrect);
    ui.feedbackTitle.textContent = attempt.isCorrect ? '回答正确' : '回答错误';
    ui.feedbackAnswer.textContent = describeAnswer(question, attempt);
    setOptionalText(ui.feedbackExplanation, question.explanation);
    setOptionalText(ui.feedbackExplanationStatus, attempt.explanationStatus);
    setOptionalText(ui.feedbackAnswerCorrectionStatus, attempt.answerCorrectionStatus);
    ui.editExplanation.textContent = question.explanation ? '编辑解析' : '添加解析';
    setOptionalText(ui.mistakeFeedback, describeMistakeResult(attempt.mistakeResult));
  }

  function describeAnswer(question, attempt) {
    if (question.type === 'true-false') {
      return `正确答案为 ${question.options[question.correct[0]]}`;
    }
    const correctChoices = attempt.order.flatMap((originalIndex, displayIndex) => {
      if (!question.correct.includes(originalIndex)) return [];
      return `${letters[displayIndex]}. ${question.options[originalIndex]}`;
    });
    return `正确答案为 ${correctChoices.join('、')}`;
  }

  function renderQuestion(focusTitle = false) {
    const item = questions[currentIndex];
    const { question } = item;
    const attempt = attempts[currentIndex];
    const isTrueFalse = question.type === 'true-false';
    const multiple = question.correct.length > 1;

    ui.summary.hidden = true;
    ui.questionView.hidden = false;
    ui.questionType.textContent = isTrueFalse ? '判断题' : (multiple ? '多选题' : '单选题');
    ui.questionPosition.textContent = `第 ${currentIndex + 1} 题 / 共 ${questions.length} 题`;
    ui.questionTitle.textContent = question.stem;
    ui.questionHint.textContent = isTrueFalse
      ? '判断题干是否正确'
      : (multiple ? '可选择多个答案，选完后提交' : '选择 1 个答案后提交');
    ui.questionHint.hidden = attempt.submitted;
    setOptionalText(ui.questionSource, practice.review ? item.bankPath : '');
    const streak = attempt.mistakeResult?.streak ?? item.streak;
    const wrongCount = attempt.mistakeResult?.wrongCount ?? item.wrongCount;
    const progress = streak >= mistakeThreshold ? '已掌握' : `连续答对 ${streak} / ${mistakeThreshold} 次`;
    const mistakes = wrongCount ? `累计答错 ${wrongCount} 次 · ` : '';
    setOptionalText(ui.mistakeStreak, practice.review && Number.isInteger(streak) ? mistakes + progress : '');

    renderOptions(question, attempt);
    renderFeedback(question, attempt);
    ui.submit.hidden = attempt.submitted;
    ui.submitLabel.textContent = attempt.saveError ? '重试保存' : '提交答案';
    ui.next.textContent = currentIndex === questions.length - 1 ? '查看结果' : '下一题';
    updatePracticeControls();
    renderAttemptStatus(attempt);

    if (focusTitle) ui.questionTitle.focus();
  }

  function practiceIsBusy() {
    return practiceReloading || attempts[currentIndex].saving;
  }

  function updatePracticeControls() {
    const attempt = attempts[currentIndex];
    const busy = practiceIsBusy();
    ui.submit.disabled = busy || attempt.submitted || attempt.selection.size === 0;
    ui.previous.disabled = busy || currentIndex === 0;
    ui.next.disabled = busy;
    ui.openQuestionMap.disabled = busy;
    ui.reset.disabled = busy;
    ui.editExplanation.disabled = busy;
    ui.editAnswer.disabled = busy;
    ui.summaryRestart.disabled = busy;
    ui.summaryReview.disabled = busy;
    ui.backToBanks.disabled = busy;
  }

  function setOptionalText(element, message) {
    element.textContent = message;
    element.hidden = !message;
  }

  function showAttemptStatus(message, isError = false) {
    ui.attemptSaveStatus.classList.toggle('is-error', isError);
    setOptionalText(ui.attemptSaveStatus, message);
  }

  function renderAttemptStatus(attempt) {
    if (practiceReloading) {
      showAttemptStatus('正在读取复习题目…');
    } else if (attempt.saving) {
      showAttemptStatus('正在保存错题记录…');
    } else {
      showAttemptStatus(attempt.saveError, Boolean(attempt.saveError));
    }
  }

  function describeMistakeResult(result) {
    switch (result?.status) {
      case 'added': return result.wrongCount > 1 ? '已重新加入今日待复习' : '已加入错题本';
      case 'reset': return '已加入今日待复习，连续答对次数已清零';
      case 'progress': return `明天再复习，连续答对满 ${result.threshold} 次即可掌握`;
      case 'removed': return '已掌握，可在「已掌握题目」中再次练习';
      case 'unchanged': return result.streak >= result.threshold ? '已掌握，复习进度不变' : '错题记录未变更';
      default: return '';
    }
  }

  function clearQuickResult() {
    ui.quickResult.hidden = true;
    ui.quickAnswer.textContent = '';
    setOptionalText(ui.quickMistakeFeedback, '');
  }

  function revisitQuestion(index) {
    currentIndex = index;
    renderQuestion(true);
  }

  function jumpToQuestion(index) {
    if (!questions[index] || practiceIsBusy()) return;
    clearQuickResult();
    revisitQuestion(index);
  }

  function getPracticeCounts() {
    const correct = attempts.filter((attempt) => attempt.isCorrect).length;
    return { correct, incorrect: answeredCount - correct, unanswered: questions.length - answeredCount };
  }

  function openQuestionMap() {
    if (workspace !== 'practice' || practiceIsBusy() || ui.questionMapDialog.open) return;

    const { correct, incorrect, unanswered } = getPracticeCounts();
    const positionLabel = ui.summary.hidden ? '当前' : '上次停留';
    ui.questionMapPosition.textContent = `${positionLabel}第 ${currentIndex + 1} 题 / 共 ${questions.length} 题`;
    ui.questionMapCorrect.textContent = correct;
    ui.questionMapIncorrect.textContent = incorrect;
    ui.questionMapUnanswered.textContent = unanswered;

    const buttons = document.createDocumentFragment();
    const states = {
      correct: { label: '答对', mark: '✓' },
      incorrect: { label: '答错', mark: '×' },
      unanswered: { label: '未作答', mark: '–' },
    };
    for (const [index, attempt] of attempts.entries()) {
      const state = !attempt.submitted ? 'unanswered' : (attempt.isCorrect ? 'correct' : 'incorrect');
      const { label, mark } = states[state];
      const button = document.createElement('button');
      button.type = 'button';
      button.className = `question-map-item is-${state}`;
      button.dataset.questionIndex = index;
      button.setAttribute('aria-label', `第 ${index + 1} 题，${label}`);
      if (index === currentIndex) button.setAttribute('aria-current', 'location');
      const indicator = document.createElement('span');
      indicator.className = 'question-map-mark';
      indicator.setAttribute('aria-hidden', 'true');
      indicator.textContent = mark;
      button.append(String(index + 1), indicator);
      buttons.append(button);
    }

    ui.questionMapList.replaceChildren(buttons);
    ui.openQuestionMap.focus();
    ui.questionMapDialog.showModal();
    ui.questionMapList.children[currentIndex].focus();
  }

  function showSummary() {
    const { correct, incorrect, unanswered } = getPracticeCounts();
    const complete = unanswered === 0;
    ui.questionView.hidden = true;
    ui.summary.hidden = false;
    ui.summaryIcon.hidden = !complete;
    ui.summaryTitle.textContent = complete ? '练习完成' : '本轮进度';
    ui.summaryScore.textContent = `${correct} / ${questions.length}`;
    ui.summaryDetail.textContent = `已作答 ${answeredCount} 道，答错 ${incorrect} 道，未作答 ${unanswered} 道。`;
    ui.summaryReview.textContent = complete ? '回看作答' : '继续答题';
    ui.summaryRestart.textContent = !complete ? '重新练习' : (practice.review ? '继续复习' : '再练一遍');
    ui.summaryReview.classList.toggle('primary-button', !complete);
    ui.summaryReview.classList.toggle('navigation-button', complete);
    ui.summaryRestart.classList.toggle('primary-button', complete);
    ui.summaryRestart.classList.toggle('navigation-button', !complete);
    updatePracticeControls();
    ui.summaryTitle.focus();
  }

  function goNext() {
    if (practiceIsBusy()) return;

    if (currentIndex === questions.length - 1) {
      showSummary();
    } else {
      revisitQuestion(currentIndex + 1);
    }
  }

  function startPractice(items) {
    clearQuickResult();
    currentIndex = 0;
    answeredCount = 0;
    practiceReloading = false;
    const order = createOrder(items.length, ui.shuffleQuestions.checked);
    questions = order.map((index) => items[index]);
    attempts = questions.map(() => ({
      order: null,
      selection: new Set(),
      submitted: false,
      isCorrect: false,
      submission: null,
      saving: false,
      saveError: '',
      mistakeResult: null,
      explanationStatus: '',
      answerCorrectionStatus: '',
    }));
    renderProgress();
    showWorkspace('practice');
    ui.bankName.textContent = practice.name;
    const { bankPath } = items[0];
    const separator = bankPath.lastIndexOf('/');
    setOptionalText(ui.bankSource, !practice.review && separator !== -1 ? bankPath.slice(0, separator) : '');
    ui.bankMeta.textContent = practice.review
      ? `${items.length} 道题 · ${practice.reviewScope.kind === 'all' ? '本轮复习' : mistakeLabels[practice.reviewScope.filter]}`
      : `${items.length} 道题 · 本地文件`;
    renderQuestion(true);
  }

  function showWorkspace(view) {
    workspace = view;
    if (view !== 'banks' && questionSearch?.controller) clearQuestionSearch();
    const practicing = view === 'practice';
    const reviewing = practicing && practice.review;
    ui.bankPicker.hidden = view !== 'banks';
    ui.mistakesView.hidden = view !== 'mistakes';
    ui.practiceView.hidden = ui.backToBanks.hidden = ui.reset.hidden = !practicing;
    ui.workspaceNav.hidden = practicing;
    ui.showBanks.setAttribute('aria-current', view === 'banks' ? 'page' : 'false');
    ui.openMistakes.setAttribute('aria-current', view === 'mistakes' ? 'page' : 'false');
    ui.backToBanksLabel.textContent = reviewing ? '返回错题本' : '返回题库列表';
  }

  function showLibraryStatus(message, isError = false) {
    ui.libraryStatus.classList.toggle('is-error', isError);
    ui.libraryStatus.textContent = message;
  }

  function showEmptyLibrary(title, description) {
    ui.bankEmptyTitle.textContent = title;
    ui.bankEmptyDescription.textContent = description;
    ui.bankEmptyDescription.hidden = false;
    ui.bankEmpty.hidden = false;
  }

  async function requestLocal(url, options = {}) {
    let response;
    try {
      response = await fetch(url, { cache: 'no-store', ...options });
    } catch {
      throw new Error('无法连接本地刷题服务。');
    }

    if (response.ok) return response;
    const body = await response.json().catch(() => null);
    const error = new Error(body?.error || `本地服务返回错误（${response.status}）。`);
    error.status = response.status;
    throw error;
  }

  async function readBankList(options) {
    const response = await requestLocal('/api/banks', options);
    const { banks } = await response.json();
    return banks;
  }

  async function readBank(path, options) {
    const response = await requestLocal(`/api/bank?path=${encodeURIComponent(path)}`, options);
    const contents = await response.text();
    return {
      revision: response.headers.get('ETag'),
      questions: bank.parse(contents, path, { allowEmpty: true }),
    };
  }

  function questionIdentity({ stem, type, options, correct }) {
    const normalize = (text) => text.replace(/\r\n?/g, '\n').trim();
    const choices = options.map((option, index) =>
      JSON.stringify([normalize(option), correct.includes(index)]));
    return JSON.stringify([normalize(stem), type, choices.sort()]);
  }

  function findQuestionSource(item, source, action) {
    if (item.sourceRevision === source.revision && source.questions[item.sourceIndex]) {
      return item.sourceIndex;
    }
    const identity = questionIdentity(item.question);
    const matches = source.questions.flatMap((question, index) =>
      questionIdentity(question) === identity ? [index] : []);
    if (matches.length > 1) throw new Error(`原题库中有多道匹配的题。请打开原题库，在对应题目作答后${action}。`);
    if (matches.length === 0) throw new Error('原题库中找不到对应题目，可能已被修改或删除。');
    return matches[0];
  }

  function updateBankQuestion({ item, index, revision }, newRevision, changes) {
    for (const cached of bankQuestions) {
      if (cached === item || cached.bankPath !== item.bankPath || cached.sourceRevision !== revision) continue;
      cached.sourceRevision = newRevision;
      if (cached.sourceIndex === index) cached.question = { ...cached.question, ...changes };
    }
    item.sourceRevision = newRevision;
    item.sourceIndex = index;
    item.question = { ...item.question, ...changes };
  }

  function showExplanationStatus(message, isError = false) {
    ui.explanationStatus.classList.toggle('is-error', isError);
    setOptionalText(ui.explanationStatus, message);
  }

  function updateExplanationControls(edit) {
    ui.explanationDraft.disabled = !edit.question;
    ui.explanationDraft.readOnly = edit.saving;
    ui.saveExplanation.disabled = !edit.revision || edit.saving;
    ui.cancelExplanation.disabled = edit.saving;
  }

  async function openExplanationEditor() {
    const item = questions[currentIndex];
    const attempt = attempts[currentIndex];
    if (!attempt?.submitted || practiceReloading || ui.explanationDialog.open) return;

    explanationEdit?.controller.abort();
    const controller = new AbortController();
    const edit = { item, attempt, controller, saving: false };
    const savedDraft = conflictedExplanation?.item === item ? conflictedExplanation.draft : undefined;
    conflictedExplanation = null;
    explanationEdit = edit;
    ui.explanationDialogTitle.textContent = item.question.explanation ? '编辑解析' : '添加解析';
    ui.explanationTarget.textContent = `题库/${item.bankPath}`;
    ui.explanationDraft.value = savedDraft ?? item.question.explanation;
    showExplanationStatus('正在读取原题库…');
    updateExplanationControls(edit);
    ui.explanationDialog.showModal();

    const timeout = window.setTimeout(() => controller.abort(), 12000);
    try {
      const source = await readBank(item.bankPath, { signal: controller.signal });
      if (explanationEdit !== edit || !ui.explanationDialog.open) return;
      if (!source.revision) throw new Error('请重新启动本地刷题服务。');
      edit.index = findQuestionSource(item, source, '编辑解析');
      edit.question = source.questions[edit.index];
      edit.revision = source.revision;
      ui.explanationDialogTitle.textContent = edit.question.explanation ? '编辑解析' : '添加解析';
      ui.explanationDraft.value = savedDraft ?? edit.question.explanation;
      showExplanationStatus(savedDraft === undefined ? '' : '已恢复草稿，请确认后保存。');
      updateExplanationControls(edit);
      ui.explanationDraft.focus();
    } catch (error) {
      if (explanationEdit !== edit || !ui.explanationDialog.open) return;
      if (savedDraft !== undefined) conflictedExplanation = { item, draft: savedDraft };
      let message = error.message;
      if (controller.signal.aborted) message = '读取原题库超时。请关闭窗口后重试。';
      if (error.status === 404) message = '找不到原题库，请检查文件是否已移走或改名。';
      showExplanationStatus(message, true);
    } finally {
      window.clearTimeout(timeout);
    }
  }

  async function saveExplanation(event) {
    event.preventDefault();
    const edit = explanationEdit;
    if (!edit?.revision || edit.saving) return;
    const { item, attempt, index, question, revision } = edit;
    const explanation = ui.explanationDraft.value.trim();
    const controller = new AbortController();
    const timeout = window.setTimeout(() => controller.abort(), 12000);
    edit.saving = true;
    showExplanationStatus('正在保存解析…');
    updateExplanationControls(edit);

    let result;
    try {
      const response = await requestLocal('/api/banks/explanation', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ path: item.bankPath, index, question, revision, explanation }),
        signal: controller.signal,
      });
      result = await response.json();
    } catch (error) {
      let message = controller.signal.aborted ? '保存解析超时，请重试。' : error.message;
      if (error.status === 409) {
        edit.revision = '';
        conflictedExplanation = { item, draft: ui.explanationDraft.value };
        message = `${message} 关闭后重新打开可读取最新题库，当前草稿会保留。`;
      }
      showExplanationStatus(message, true);
      return;
    } finally {
      window.clearTimeout(timeout);
      edit.saving = false;
      updateExplanationControls(edit);
    }

    updateBankQuestion(edit, result.revision, { explanation: result.explanation });
    attempt.explanationStatus = result.warning || (result.explanation ? '解析已保存。' : '解析已清除。');
    renderFeedback(item.question, attempt);
    ui.explanationDialog.close();
  }

  function correctionSelection() {
    return Array.from(ui.answerCorrectionOptions.querySelectorAll('input:checked'), (input) => Number(input.value))
      .sort((left, right) => left - right);
  }

  function sameAnswer(left, right) {
    return left.length === right.length && left.every((index) => right.includes(index));
  }

  function showAnswerCorrectionStatus(message, isError = false) {
    ui.answerCorrectionStatus.classList.toggle('is-error', isError);
    setOptionalText(ui.answerCorrectionStatus, message);
  }

  function updateAnswerCorrectionControls(edit) {
    const correct = correctionSelection();
    ui.saveAnswerCorrection.disabled = !edit.revision || edit.saving || correct.length === 0
      || sameAnswer(correct, edit.question.correct);
    ui.cancelAnswerCorrection.disabled = edit.saving;
    for (const input of ui.answerCorrectionOptions.querySelectorAll('input')) {
      input.disabled = edit.saving;
    }
  }

  function renderAnswerCorrectionOptions(edit, selected) {
    const { question, attempt } = edit;
    const judgment = question.type === 'true-false';
    const choices = document.createDocumentFragment();
    for (const [displayIndex, originalIndex] of attempt.order.entries()) {
      const label = document.createElement('label');
      label.className = 'answer-correction-option';
      const input = document.createElement('input');
      input.type = judgment ? 'radio' : 'checkbox';
      input.name = 'correct-answer';
      input.value = String(originalIndex);
      input.checked = selected.includes(originalIndex);
      const text = document.createElement('span');
      const option = question.options[originalIndex];
      text.textContent = judgment ? option : `${letters[displayIndex]}. ${option}`;
      label.append(input, text);
      choices.append(label);
    }
    ui.answerCorrectionOptions.replaceChildren(choices);
  }

  async function openAnswerCorrection() {
    const item = questions[currentIndex];
    const attempt = attempts[currentIndex];
    if (!attempt?.submitted || practiceIsBusy() || ui.answerCorrectionDialog.open) return;

    answerCorrection?.controller.abort();
    const controller = new AbortController();
    const edit = { item, attempt, controller, saving: false };
    const draft = conflictedAnswerCorrection?.attempt === attempt ? conflictedAnswerCorrection.correct : null;
    conflictedAnswerCorrection = null;
    answerCorrection = edit;
    ui.answerCorrectionTarget.textContent = `题库/${item.bankPath}`;
    ui.answerCorrectionOptions.replaceChildren();
    showAnswerCorrectionStatus('正在读取原题库…');
    updateAnswerCorrectionControls(edit);
    ui.answerCorrectionDialog.showModal();

    const timeout = window.setTimeout(() => controller.abort(), 12000);
    try {
      const source = await readBank(item.bankPath, { signal: controller.signal });
      if (answerCorrection !== edit || !ui.answerCorrectionDialog.open) return;
      if (!source.revision) throw new Error('请重新启动本地刷题服务。');
      const index = findQuestionSource(item, source, '勘误');
      const question = source.questions[index];
      if (question.options.length !== item.question.options.length
        || question.options.some((option, index) => option !== item.question.options[index])
        || !sameAnswer(question.correct, item.question.correct)) {
        throw new Error('原题的选项或正确答案已变更，请重新打开题库后勘误。');
      }
      Object.assign(edit, { index, question, revision: source.revision });
      renderAnswerCorrectionOptions(edit, draft ?? question.correct);
      updateAnswerCorrectionControls(edit);
      showAnswerCorrectionStatus(draft ? '已恢复上次选择。请确认后保存。' : '');
      ui.answerCorrectionOptions.querySelector('input:checked')?.focus();
    } catch (error) {
      if (answerCorrection !== edit || !ui.answerCorrectionDialog.open) return;
      if (draft) conflictedAnswerCorrection = { attempt, correct: draft };
      let message = error.message;
      if (controller.signal.aborted) message = '读取原题库超时。请关闭窗口后重试。';
      if (error.status === 404) message = '找不到原题库，请检查文件是否已移走或改名。';
      showAnswerCorrectionStatus(message, true);
    } finally {
      window.clearTimeout(timeout);
    }
  }

  function describeAnswerCorrection({ mistakeStatus, warning }) {
    if (warning) return warning;
    switch (mistakeStatus) {
      case 'removed': return '答案已勘误，这道题已从错题本移出。';
      case 'reset': return '答案已勘误，错题本已更新，连续答对次数已清零。';
      case 'added': return '答案已勘误，这道题已加入错题本。';
      default: return '答案已勘误。';
    }
  }

  async function saveAnswerCorrection(event) {
    event.preventDefault();
    const edit = answerCorrection;
    if (!edit?.revision || edit.saving) return;
    const { item, attempt, index, question, revision } = edit;
    const correct = correctionSelection();
    if (correct.length === 0 || sameAnswer(correct, question.correct)) return;

    const controller = new AbortController();
    const timeout = window.setTimeout(() => controller.abort(), 12000);
    edit.saving = true;
    showAnswerCorrectionStatus('正在保存勘误…');
    updateAnswerCorrectionControls(edit);
    let result;
    try {
      const response = await requestLocal('/api/banks/answer', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ path: item.bankPath, index, question, revision, correct, selection: [...attempt.selection] }),
        signal: controller.signal,
      });
      result = await response.json();
    } catch (error) {
      let message = controller.signal.aborted ? '保存勘误超时，请重试。' : error.message;
      if (error.status === 409) {
        edit.revision = '';
        conflictedAnswerCorrection = { attempt, correct };
        message = `${message} 关闭后重新打开可读取最新题库，当前选择会保留。`;
      }
      showAnswerCorrectionStatus(message, true);
      return;
    } finally {
      window.clearTimeout(timeout);
      edit.saving = false;
      updateAnswerCorrectionControls(edit);
    }

    updateBankQuestion(edit, result.revision, { correct: result.correct, type: result.type, explanation: question.explanation });
    attempt.isCorrect = result.isCorrect;
    attempt.mistakeResult = null;
    item.streak = !result.isCorrect && !result.warning ? 0 : undefined;
    item.wrongCount = undefined;
    attempt.answerCorrectionStatus = describeAnswerCorrection(result);
    renderQuestion();
    ui.answerCorrectionDialog.close();
  }

  function categoryFromPath(path) {
    const separator = path.indexOf('/');
    return separator === -1 ? '' : path.slice(0, separator);
  }

  function categoryLabel(category) {
    return category || '未分类（根目录）';
  }

  function groupByCategory(banks) {
    const groups = new Map();
    for (const bank of banks) {
      const category = categoryFromPath(bank.path);
      if (!groups.has(category)) groups.set(category, []);
      groups.get(category).push(bank);
    }
    for (const entries of groups.values()) {
      entries.sort((left, right) => fileSorter.compare(left.path, right.path));
    }
    return [...groups].sort(([left], [right]) => fileSorter.compare(left, right));
  }

  function renderCategories(container, groups, expansion, renderEntry, reviewing = false) {
    const categories = document.createDocumentFragment();
    groups.forEach(([category, banks], index) => {
      const group = document.createElement('li');
      const heading = document.createElement('div');
      const toggle = document.createElement('button');
      const folder = document.createElement('span');
      const label = document.createElement('span');
      const total = document.createElement('span');
      const indicator = document.createElement('span');
      const items = document.createElement('ul');
      const title = categoryLabel(category);

      group.className = 'category-group';
      group.dataset.category = category;
      heading.className = 'category-heading';
      toggle.className = 'category-toggle';
      toggle.type = 'button';
      folder.className = 'category-folder';
      folder.setAttribute('aria-hidden', 'true');
      label.className = 'category-label';
      label.textContent = title;
      total.className = 'category-total';
      total.textContent = reviewing
        ? `${banks.reduce((count, bank) => count + bank.count, 0)} 道错题`
        : `${banks.length} 套题`;
      indicator.className = 'category-indicator';
      indicator.setAttribute('aria-hidden', 'true');
      items.className = 'category-items';
      items.id = `${container.id}-category-${index}`;
      toggle.setAttribute('aria-controls', items.id);

      function setExpanded(expanded) {
        toggle.setAttribute('aria-expanded', String(expanded));
        items.hidden = !expanded;
      }

      setExpanded(expansion.get(category) ?? (groups.length === 1));
      toggle.addEventListener('click', () => {
        const expanded = items.hidden;
        expansion.set(category, expanded);
        setExpanded(expanded);
      });
      toggle.append(folder, label, total, indicator);
      heading.append(toggle);

      if (reviewing) {
        const review = document.createElement('button');
        review.className = 'button navigation-button category-review';
        review.type = 'button';
        review.textContent = '重刷本分类';
        review.setAttribute('aria-label', `重刷「${title}」分类的错题`);
        review.addEventListener('click', () => openMistakePractice({ kind: 'category', category, filter: mistakeFilter }));
        heading.append(review);
      }
      for (const bank of banks) items.append(renderEntry(bank));
      group.append(heading, items);
      categories.append(group);
    });
    container.replaceChildren(categories);
  }

  function renderBankEntry(file) {
    const entry = document.createElement('li');
    const button = document.createElement('button');
    const info = document.createElement('span');
    const name = document.createElement('span');
    const path = document.createElement('span');
    const format = document.createElement('span');
    const subdirectory = file.path.split('/').slice(1, -1).join('/');

    entry.className = 'bank-entry';
    button.className = 'bank-entry-button';
    button.type = 'button';
    info.className = 'bank-entry-info';
    name.className = 'bank-entry-name';
    name.textContent = file.name;
    path.className = 'bank-entry-path';
    path.hidden = !subdirectory;
    path.textContent = subdirectory;
    format.className = 'bank-entry-format';
    format.textContent = file.name.split('.').at(-1).toUpperCase();

    button.addEventListener('click', () => openBank(file));
    info.append(name, path);
    button.append(info, format);
    entry.append(button);
    if (editor) {
      const addQuestion = document.createElement('button');
      addQuestion.className = 'button bank-add-question';
      addQuestion.type = 'button';
      addQuestion.textContent = '添加题目';
      addQuestion.setAttribute('aria-label', `添加题目至 ${file.path}`);
      addQuestion.addEventListener('click', () => editor.openQuestion(file));
      entry.classList.add('bank-entry-editable');
      entry.append(addQuestion);
    }
    return entry;
  }

  function renderBankList(files) {
    const groups = groupByCategory(files);
    const directories = new Set(files.map(({ path }) => path.split('/').slice(0, -1).join('/')).filter(Boolean));
    editor?.setDirectories([...directories].sort(fileSorter.compare));
    ui.folderCount.textContent = `${groups.length} 个分类 · ${files.length} 套题`;
    renderCategories(ui.bankList, groups, bankCategoryExpansion, renderBankEntry);
    ui.bankList.hidden = files.length === 0;
    if (files.length === 0) {
      showEmptyLibrary('题库目录为空', '点击「新建题库」，或将 CSV 或 JSON 文件放入「题库」目录后刷新。');
    }
  }

  async function loadLibrary() {
    const sequence = ++requestSequence;
    ui.bankList.hidden = true;
    ui.bankEmpty.hidden = true;
    ui.folderCount.textContent = '';

    if (window.location.protocol === 'file:') {
      ui.questionSearchForm.hidden = true;
      showEmptyLibrary('请从本地启动器打开', '双击软件目录里的「run.command」，浏览器会自动显示题库列表。');
      return;
    }

    showLibraryStatus('正在读取题库列表…');
    try {
      const banks = await readBankList();
      if (sequence !== requestSequence) return;
      renderBankList(banks);
      showLibraryStatus('');
    } catch (error) {
      if (sequence !== requestSequence) return;
      showLibraryStatus(error.message, true);
      showEmptyLibrary('无法显示题库', '请确认本地刷题服务正在运行，然后刷新页面。');
    }
  }

  function normalizeSearchText(text) {
    return text.normalize('NFKC').toLowerCase().replace(/\s+/g, ' ').trim();
  }

  function showQuestionSearchStatus(message, isError = false) {
    ui.questionSearchStatus.classList.toggle('is-error', isError);
    setOptionalText(ui.questionSearchStatus, message);
  }

  function clearQuestionSearch() {
    questionSearch?.controller?.abort();
    questionSearch = null;
    ui.questionSearchInput.value = '';
    ui.clearQuestionSearch.hidden = true;
    ui.questionSearchResults.hidden = true;
    ui.bankCategories.hidden = false;
    ui.questionSearchList.replaceChildren();
    ui.moreQuestionSearch.hidden = true;
  }

  function renderQuestionSearchResult({ path, stem, options, type }) {
    const entry = document.createElement('li');
    const source = document.createElement('p');
    const title = document.createElement('h3');
    const optionList = document.createElement('ul');
    entry.className = 'question-search-result';
    source.className = 'question-search-source';
    source.textContent = path;
    title.className = 'question-search-stem';
    title.textContent = stem;
    optionList.className = 'question-search-options';

    options.forEach((option, index) => {
      const item = document.createElement('li');
      if (type !== 'true-false') {
        const letter = document.createElement('span');
        letter.className = 'question-search-option-letter';
        letter.textContent = letters[index];
        item.append(letter);
      }
      const text = document.createElement('span');
      text.className = 'question-search-option-text';
      text.textContent = option;
      item.append(text);
      optionList.append(item);
    });

    entry.append(source, title, optionList);
    return entry;
  }

  function appendQuestionSearchPage(search) {
    const start = search.shown;
    const page = search.results.slice(start, start + SEARCH_PAGE_SIZE);
    const fragment = document.createDocumentFragment();
    for (const result of page) fragment.append(renderQuestionSearchResult(result));
    ui.questionSearchList.append(fragment);
    search.shown += page.length;
    ui.moreQuestionSearch.hidden = search.shown >= search.results.length;
    return ui.questionSearchList.children[start];
  }

  async function searchQuestions(event) {
    event.preventDefault();
    const keyword = normalizeSearchText(ui.questionSearchInput.value);
    if (!keyword) {
      clearQuestionSearch();
      ui.questionSearchInput.focus();
      return;
    }

    questionSearch?.controller?.abort();
    const controller = new AbortController();
    const search = { controller, results: [], shown: 0 };
    questionSearch = search;
    ui.clearQuestionSearch.hidden = false;
    ui.bankCategories.hidden = true;
    ui.questionSearchResults.hidden = false;
    ui.questionSearchCount.textContent = '';
    ui.questionSearchList.replaceChildren();
    ui.moreQuestionSearch.hidden = true;
    showQuestionSearchStatus('正在搜索题库…');

    const options = { signal: controller.signal };
    try {
      const banks = await readBankList(options);
      let unavailable = 0;
      for (let start = 0; start < banks.length && !controller.signal.aborted; start += SEARCH_BATCH_SIZE) {
        const batch = banks.slice(start, start + SEARCH_BATCH_SIZE);
        const sources = await Promise.allSettled(batch.map(({ path }) => readBank(path, options)));
        if (controller.signal.aborted) return;
        sources.forEach((source, index) => {
          if (source.status === 'rejected') {
            unavailable += 1;
            return;
          }
          for (const { stem, type, options } of source.value.questions) {
            if (normalizeSearchText(stem).includes(keyword) || options.some((option) => normalizeSearchText(option).includes(keyword))) {
              search.results.push({ path: batch[index].path, stem, type, options });
            }
          }
        });
      }

      if (questionSearch !== search) return;
      ui.questionSearchCount.textContent = `${search.results.length} 道题`;
      appendQuestionSearchPage(search);
      if (unavailable) {
        showQuestionSearchStatus(`有 ${unavailable} 套题库无法读取。`, true);
      } else if (banks.length === 0) {
        showQuestionSearchStatus('题库目录为空。');
      } else {
        showQuestionSearchStatus(search.results.length ? '' : '没有找到匹配的题目。');
      }
    } catch (error) {
      if (questionSearch === search) showQuestionSearchStatus(error.message, true);
    } finally {
      search.controller = null;
    }
  }

  async function openBank(file) {
    const sequence = ++requestSequence;
    showLibraryStatus(`正在读取 ${file.name}…`);

    let source;
    try {
      source = await readBank(file.path);
    } catch (error) {
      if (sequence !== requestSequence) return;
      showLibraryStatus(`无法读取 ${file.name}。${error.message}`, true);
      return;
    }

    if (sequence !== requestSequence) return;
    const { questions: imported, revision: sourceRevision } = source;
    if (imported.length === 0) {
      showLibraryStatus(`${file.name} 还没有题目，可点击「添加题目」。`);
      return;
    }
    const bankPath = file.path;
    bankQuestions = imported.map((question, sourceIndex) => ({ bankPath, question, sourceIndex, sourceRevision }));
    practice = { name: bankDisplayName(bankPath), review: false };
    showLibraryStatus('');
    startPractice(bankQuestions);
  }

  function bankDisplayName(bankPath) {
    const fileName = bankPath.split('/').at(-1);
    return fileName.replace(/\.(csv|json)$/i, '') || fileName;
  }

  function showMistakesStatus(message, isError = false) {
    ui.mistakesStatus.classList.toggle('is-error', isError);
    ui.mistakesStatus.textContent = message;
  }

  async function readMistakes(filter) {
    const response = await requestLocal(`/api/mistakes?scope=${encodeURIComponent(filter)}`);
    const contents = await response.json();
    if (!contents.counts) throw new Error('请重新启动本地刷题服务以使用新版错题本。');
    return contents;
  }

  function renderMistakeGroup({ path: bankPath, count }) {
    const entry = document.createElement('li');
    const info = document.createElement('span');
    const name = document.createElement('span');
    const path = document.createElement('span');
    const actions = document.createElement('span');
    const total = document.createElement('span');
    const button = document.createElement('button');

    entry.className = 'mistake-bank-entry';
    info.className = 'mistake-bank-info';
    name.className = 'mistake-bank-name';
    name.textContent = bankDisplayName(bankPath);
    path.className = 'mistake-bank-path';
    path.textContent = bankPath;
    actions.className = 'mistake-bank-actions';
    total.className = 'mistake-bank-count';
    total.textContent = `${count} 道错题`;
    button.className = 'button navigation-button mistake-bank-start';
    button.type = 'button';
    button.textContent = '重刷此题库';
    button.setAttribute('aria-label', `重刷 ${bankPath} 的错题`);
    button.addEventListener('click', () => openMistakePractice({ kind: 'bank', bankPath, filter: mistakeFilter }));
    info.append(name, path);
    actions.append(total, button);
    entry.append(info, actions);
    return entry;
  }

  function renderMistakeBook({ items, threshold, frequentThreshold, counts }) {
    mistakeThreshold = threshold;
    ui.mistakesThreshold.textContent = threshold;
    for (const button of ui.mistakeFilters) {
      button.querySelector('strong').textContent = counts[button.dataset.scope];
    }
    const descriptions = {
      today: '新错题和已到期的题，首次答对后次日再练。',
      frequent: `累计答错至少 ${frequentThreshold} 次，默认按错误次数从多到少排列。`,
      pending: '包括今天待复习的题，也可以提前练习明天的题。',
      mastered: '答错的题会重新加入「今日待复习」。',
      history: '同一套题中的错题只计一次，已掌握的题也会保留。',
    };
    const emptyTitles = {
      today: '今天没有待复习的题目',
      frequent: '暂无高频错题',
      pending: counts.history ? '已掌握全部错题' : '暂无待复习的题目',
      mastered: '暂无已掌握的题目',
      history: '暂无历史错题',
    };
    ui.mistakesDescription.textContent = descriptions[mistakeFilter];
    ui.reviewAllMistakes.disabled = items.length === 0;
    ui.mistakesEmpty.hidden = items.length > 0;
    ui.mistakesEmptyTitle.textContent = emptyTitles[mistakeFilter];
    ui.mistakesEmptyDescription.textContent = counts.history ? '可以切换到其他范围继续练习。' : '练习中答错的题目会自动收录在这里。';
    ui.mistakesList.hidden = items.length === 0;

    const bankCounts = new Map();
    for (const { bankPath } of items) {
      bankCounts.set(bankPath, (bankCounts.get(bankPath) ?? 0) + 1);
    }
    const groups = groupByCategory(Array.from(bankCounts, ([path, count]) => ({ path, count })));
    ui.mistakesCount.textContent = `${groups.length} 个分类 · ${items.length} 道题`;
    renderCategories(ui.mistakesList, groups, mistakeCategoryExpansion, renderMistakeGroup, true);
  }

  async function openMistakeBook(filter = mistakeFilter) {
    const sequence = ++requestSequence;
    const switching = workspace === 'mistakes';
    mistakeFilter = filter;
    practiceReloading = false;
    showWorkspace('mistakes');
    if (!switching) ui.mistakesTitle.focus();
    for (const button of ui.mistakeFilters) {
      button.setAttribute('aria-pressed', String(button.dataset.scope === filter));
      if (!switching) button.querySelector('strong').textContent = '—';
    }
    ui.mistakesHeading.textContent = mistakeLabels[filter];
    ui.mistakesDescription.textContent = '';
    ui.mistakesEmpty.hidden = true;
    ui.mistakesList.hidden = true;
    ui.reviewAllMistakes.disabled = true;
    ui.mistakesCount.textContent = '';
    showMistakesStatus('正在读取错题本…');
    try {
      const contents = await readMistakes(filter);
      if (sequence !== requestSequence) return;
      renderMistakeBook(contents);
      showMistakesStatus('');
    } catch (error) {
      if (sequence !== requestSequence) return;
      showMistakesStatus(error.message, true);
      ui.mistakesEmptyTitle.textContent = '错题本暂时无法读取';
      ui.mistakesEmptyDescription.textContent = '再次点击上方的范围即可重试。';
      ui.mistakesEmpty.hidden = false;
    }
  }

  function matchesReviewScope(item, scope) {
    if (scope.kind === 'bank') return item.bankPath === scope.bankPath;
    return scope.kind === 'all' || categoryFromPath(item.bankPath) === scope.category;
  }

  function reviewScopeName(scope) {
    if (scope.kind === 'bank') return bankDisplayName(scope.bankPath);
    if (scope.kind === 'category') return `${categoryLabel(scope.category)}错题`;
    return mistakeLabels[scope.filter];
  }

  async function openMistakePractice(scope) {
    const sequence = ++requestSequence;
    const restarting = workspace === 'practice';
    if (restarting) {
      practiceReloading = true;
      if (ui.questionView.hidden) {
        updatePracticeControls();
        showAttemptStatus('正在读取复习题目…');
      } else {
        renderQuestion();
      }
    } else {
      showMistakesStatus('正在读取复习题目…');
    }

    let contents;
    try {
      contents = await readMistakes(scope.filter);
    } catch (error) {
      if (sequence !== requestSequence) return;
      practiceReloading = false;
      if (restarting) {
        if (ui.questionView.hidden) updatePracticeControls();
        else renderQuestion();
        showAttemptStatus(error.message, true);
      } else {
        showMistakesStatus(error.message, true);
      }
      return;
    }
    if (sequence !== requestSequence) return;
    practiceReloading = false;
    mistakeThreshold = contents.threshold;
    const items = contents.items.filter((item) => matchesReviewScope(item, scope));
    if (items.length === 0) {
      showWorkspace('mistakes');
      renderMistakeBook(contents);
      showMistakesStatus('所选范围内已没有符合条件的题目。');
      ui.mistakesTitle.focus();
      return;
    }
    practice = { name: reviewScopeName(scope), reviewScope: scope, review: true };
    showMistakesStatus('');
    startPractice(items);
  }

  function restartPractice() {
    if (practice.review) return openMistakePractice(practice.reviewScope);
    startPractice(bankQuestions);
  }

  function backToBankPicker() {
    clearQuickResult();
    showWorkspace('banks');
    ui.pickerTitle.focus();
    loadLibrary();
  }

  async function recordMistakeAttempt(submission) {
    const controller = new AbortController();
    const timeout = window.setTimeout(() => controller.abort(), 12000);
    try {
      const response = await requestLocal('/api/mistakes/attempt', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(submission),
        signal: controller.signal,
      });
      return await response.json();
    } catch (error) {
      if (controller.signal.aborted) throw new Error('保存超时，请重试保存。');
      throw error;
    } finally {
      window.clearTimeout(timeout);
    }
  }

  function finishSubmission(question, attempt, isCorrect) {
    clearQuickResult();
    showAttemptStatus('');
    attempt.submitted = true;
    attempt.isCorrect = isCorrect;
    answeredCount += 1;
    renderProgress();

    if (ui.autoNext.checked && attempt.isCorrect) {
      ui.quickAnswer.textContent = describeAnswer(question, attempt);
      setOptionalText(ui.quickMistakeFeedback, describeMistakeResult(attempt.mistakeResult));
      ui.quickResult.hidden = false;
      goNext();
      return;
    }

    renderQuestion();
    ui.feedback.tabIndex = -1;
    ui.feedback.focus();
  }

  ui.options.addEventListener('change', ({ target }) => {
    const attempt = attempts[currentIndex];
    if (attempt.submitted || attempt.submission || practiceReloading) return;

    const originalIndex = Number(target.value);
    if (target.type === 'radio') attempt.selection.clear();
    if (target.checked) {
      attempt.selection.add(originalIndex);
    } else {
      attempt.selection.delete(originalIndex);
    }
    ui.submit.disabled = attempt.selection.size === 0;
  });

  ui.form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const { bankPath, question } = questions[currentIndex];
    const attempt = attempts[currentIndex];
    if (attempt.submitted || attempt.saving || practiceReloading || attempt.selection.size === 0) return;
    const isCorrect = attempt.selection.size === question.correct.length
      && question.correct.every((index) => attempt.selection.has(index));

    if (isCorrect && !practice.review) {
      finishSubmission(question, attempt, true);
      return;
    }

    attempt.submission ??= { attemptId: window.crypto.randomUUID(), bankPath, question, isCorrect, review: practice.review };
    attempt.saving = true;
    attempt.saveError = '';
    renderQuestion();
    try {
      attempt.mistakeResult = await recordMistakeAttempt(attempt.submission);
    } catch (error) {
      attempt.saveError = `错题记录保存失败。 ${error.message}`;
    }
    attempt.saving = false;

    if (workspace !== 'practice' || attempts[currentIndex] !== attempt) return;
    if (attempt.saveError) {
      renderQuestion();
      ui.submit.focus();
      return;
    }
    mistakeThreshold = attempt.mistakeResult.threshold;
    finishSubmission(question, attempt, isCorrect);
  });

  function dismissSettings(event) {
    if (ui.settings.open && !ui.settings.contains(event.target)) ui.settings.open = false;
  }
  document.addEventListener('pointerdown', dismissSettings);
  document.addEventListener('focusin', dismissSettings);
  ui.settings.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape' || !ui.settings.open) return;
    ui.settings.open = false;
    ui.settings.querySelector('summary').focus();
  });

  ui.autoNext.addEventListener('change', saveSettings);
  ui.shuffleQuestions.addEventListener('change', saveSettings);
  ui.shuffleOptions.addEventListener('change', () => {
    saveSettings();
    for (const attempt of attempts) {
      if (!attempt.submitted && !attempt.submission) attempt.order = null;
    }
    if (!ui.practiceView.hidden && !ui.questionView.hidden && !attempts[currentIndex].submitted) {
      renderQuestion();
    }
  });

  ui.editExplanation.addEventListener('click', openExplanationEditor);
  ui.explanationForm.addEventListener('submit', saveExplanation);
  ui.explanationDraft.addEventListener('input', () => {
    if (conflictedExplanation && conflictedExplanation.item === explanationEdit?.item) {
      conflictedExplanation.draft = ui.explanationDraft.value;
    }
  });
  ui.cancelExplanation.addEventListener('click', () => {
    if (!explanationEdit?.saving) ui.explanationDialog.close();
  });
  ui.explanationDialog.addEventListener('cancel', (event) => {
    if (explanationEdit?.saving) event.preventDefault();
  });
  ui.explanationDialog.addEventListener('close', () => {
    if (ui.explanationDialog.open) return;
    const edit = explanationEdit;
    edit?.controller.abort();
    explanationEdit = null;
    if (workspace === 'practice' && attempts[currentIndex] === edit?.attempt) {
      ui.editExplanation.focus();
    }
  });

  ui.editAnswer.addEventListener('click', openAnswerCorrection);
  ui.answerCorrectionForm.addEventListener('submit', saveAnswerCorrection);
  ui.answerCorrectionOptions.addEventListener('change', () => {
    const edit = answerCorrection;
    if (!edit) return;
    if (conflictedAnswerCorrection?.attempt === edit.attempt) {
      conflictedAnswerCorrection.correct = correctionSelection();
    }
    updateAnswerCorrectionControls(edit);
  });
  ui.cancelAnswerCorrection.addEventListener('click', () => {
    if (!answerCorrection?.saving) ui.answerCorrectionDialog.close();
  });
  ui.answerCorrectionDialog.addEventListener('cancel', (event) => {
    if (answerCorrection?.saving) event.preventDefault();
  });
  ui.answerCorrectionDialog.addEventListener('close', () => {
    if (ui.answerCorrectionDialog.open) return;
    const edit = answerCorrection;
    edit?.controller.abort();
    answerCorrection = null;
    if (workspace === 'practice' && attempts[currentIndex] === edit?.attempt) {
      ui.editAnswer.focus();
    }
  });

  const editor = window.BankEditor?.create({
    requestLocal,
    onBankCreated(file) {
      bankCategoryExpansion.set(categoryFromPath(file.path), true);
      loadLibrary();
    },
    onQuestionAdded(file) {
      showLibraryStatus(`已向 ${file.name} 添加题目。`);
    },
  });
  if (ui.openBankEditor) {
    if (editor && window.location.protocol !== 'file:') {
      ui.openBankEditor.addEventListener('click', editor.openCreate);
    } else {
      ui.openBankEditor.hidden = true;
    }
  }

  ui.openMistakes.addEventListener('click', () => openMistakeBook(workspace === 'mistakes' ? mistakeFilter : 'pending'));
  for (const button of ui.mistakeFilters) {
    button.addEventListener('click', () => openMistakeBook(button.dataset.scope));
  }
  ui.showBanks.addEventListener('click', () => {
    if (workspace === 'banks') clearQuestionSearch();
    backToBankPicker();
  });
  ui.questionSearchForm.addEventListener('submit', searchQuestions);
  ui.questionSearchInput.addEventListener('input', () => {
    if (questionSearch && !ui.questionSearchInput.value.trim()) clearQuestionSearch();
  });
  ui.clearQuestionSearch.addEventListener('click', () => {
    clearQuestionSearch();
    ui.questionSearchInput.focus();
  });
  ui.moreQuestionSearch.addEventListener('click', () => {
    if (!questionSearch || questionSearch.controller) return;
    const firstAdded = appendQuestionSearchPage(questionSearch);
    if (firstAdded) {
      firstAdded.tabIndex = -1;
      firstAdded.focus();
    }
  });
  ui.reviewAllMistakes.addEventListener('click', () => openMistakePractice({ kind: 'all', filter: mistakeFilter }));
  ui.backToBanks.addEventListener('click', () => {
    if (practice.review) openMistakeBook();
    else backToBankPicker();
  });
  ui.previous.addEventListener('click', () => jumpToQuestion(currentIndex - 1));
  ui.next.addEventListener('click', () => {
    clearQuickResult();
    goNext();
  });
  ui.openQuestionMap.addEventListener('click', openQuestionMap);
  ui.closeQuestionMap.addEventListener('click', () => ui.questionMapDialog.close());
  ui.questionMapList.addEventListener('click', (event) => {
    const button = event.target.closest('button[data-question-index]');
    if (!button) return;
    ui.questionMapDialog.close();
    jumpToQuestion(Number(button.dataset.questionIndex));
  });
  ui.reset.addEventListener('click', restartPractice);
  ui.summaryRestart.addEventListener('click', restartPractice);
  ui.summaryReview.addEventListener('click', () => {
    const firstUnanswered = attempts.findIndex((attempt) => !attempt.submitted);
    jumpToQuestion(Math.max(0, firstUnanswered));
  });

  loadSettings();
  showWorkspace('banks');
  loadLibrary();
})();
