(() => {
  'use strict';

  const letters = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
  const fieldNames = {
    stem: ['question', 'stem', '题目', '题干', '问题'],
    options: ['options', '选项'],
    type: ['type', '题型', '类型'],
    answer: ['answer', 'answers', '答案', '正确答案'],
    explanation: ['explanation', '解析', '答案解析'],
  };
  const judgmentTypes = new Set(['判断', '判断题', '是非题', 'truefalse', 'boolean', 'tf', 'judge', 'judgment', 'judgement']);
  const choiceTypes = new Set(['单选', '单选题', '多选', '多选题', 'single', 'singlechoice', 'multiple', 'multiplechoice']);
  const trueAnswers = new Set(['正确', '对', '真', '是', '√', '✓', '✔', 'true', 't']);
  const falseAnswers = new Set(['错误', '错', '假', '否', '×', '✗', '✘', 'false', 'f']);

  function fail(location, message) {
    throw new Error(`${location}：${message}`);
  }

  function optionIndex(label) {
    const match = label.trim().normalize('NFKC').match(/^(?:选项\s*|option\s*)?([A-Z])$/i);
    return match ? letters.indexOf(match[1].toUpperCase()) : -1;
  }

  function orderedOptions(entries, location) {
    const positions = new Map();
    for (const [label, value] of entries) {
      const index = optionIndex(label);
      if (index < 0) continue;
      if (positions.has(index)) fail(location, `选项 ${letters[index]} 重复出现。`);
      positions.set(index, value);
    }

    const indices = [...positions.keys()].sort((left, right) => left - right);
    if (indices.some((position, index) => position !== index)) {
      fail(location, '选项字母必须从 A 开始连续排列。');
    }
    return indices.map((index) => positions.get(index));
  }

  function normalizeAnswer(value, optionCount, location) {
    let labels;
    if (Array.isArray(value)) {
      labels = value.map((label) => typeof label === 'string' ? label.trim().normalize('NFKC').toUpperCase() : '');
    } else if (typeof value === 'string') {
      labels = [...value.normalize('NFKC').toUpperCase().replace(/[\s,、;|/]+/g, '')];
    } else {
      labels = [];
    }

    if (labels.length === 0 || labels.some((label) => !/^[A-Z]$/.test(label))) {
      fail(location, '答案请填写选项字母，例如 C、AC 或 ["A", "C"]。');
    }
    const correct = labels.map((label) => letters.indexOf(label));
    if (correct.some((index) => index >= optionCount)) {
      fail(location, '答案引用了本题没有的选项。');
    }
    if (new Set(correct).size !== correct.length) {
      fail(location, '答案包含重复的选项。');
    }
    return correct.sort((left, right) => left - right);
  }

  function truthValue(value) {
    if (typeof value === 'boolean') return value;
    if (typeof value !== 'string') return undefined;
    const text = value.trim().normalize('NFKC').toLowerCase();
    if (trueAnswers.has(text)) return true;
    if (falseAnswers.has(text)) return false;
    return undefined;
  }

  function normalizeJudgment(type, options, answer, location) {
    const declaredType = typeof type === 'string' ? type.trim().normalize('NFKC').toLowerCase().replace(/[\s_/-]+/g, '') : '';
    if (choiceTypes.has(declaredType)) return null;

    const optionCount = options?.length ?? 0;
    const optionTruth = Array.isArray(options) ? options.map(truthValue) : [];
    const hasTruthPair = optionTruth.length === 2 && optionTruth.includes(true) && optionTruth.includes(false);
    const singleAnswer = Array.isArray(answer) && answer.length === 1 ? answer[0] : answer;
    let correct = truthValue(singleAnswer);
    const label = typeof singleAnswer === 'string' ? singleAnswer.trim().normalize('NFKC').toUpperCase() : '';
    const hasChoiceLabel = label === 'A' || label === 'B';

    if (!judgmentTypes.has(declaredType)) {
      const hasJudgmentAnswer = correct !== undefined || (hasTruthPair && hasChoiceLabel);
      if (!hasJudgmentAnswer || (optionCount !== 0 && !hasTruthPair)) return null;
    }

    if (options != null && (!Array.isArray(options) || (optionCount !== 0 && !hasTruthPair))) {
      fail(location, '判断题可以省略选项，或填写一对表示正确和错误的选项。');
    }
    if (correct === undefined && hasChoiceLabel) {
      correct = hasTruthPair ? optionTruth[letters.indexOf(label)] : label === 'A';
    }
    if (correct === undefined) fail(location, '判断题答案请填写正确、错误、true 或 false。');
    return { type: 'true-false', options: ['正确', '错误'], correct: [correct ? 0 : 1] };
  }

  function normalizeQuestion({ stem, type, options, answer, explanation }, location) {
    if (typeof stem !== 'string' || !stem.trim()) fail(location, '请填写题目。');
    if (explanation != null && typeof explanation !== 'string') {
      fail(location, '解析必须为文字。');
    }
    const base = { stem: stem.trim(), explanation: explanation?.trim() ?? '' };
    const judgment = normalizeJudgment(type, options, answer, location);
    if (judgment) return { ...base, ...judgment };

    if (!Array.isArray(options) || options.length < 2 || options.length > letters.length) {
      fail(location, '每题需要 2 到 26 个选项。');
    }
    if (options.some((option) => typeof option !== 'string' || !option.trim())) {
      fail(location, '选项内容必须为非空文字。');
    }
    const correct = normalizeAnswer(answer, options.length, location);
    return {
      ...base,
      type: correct.length > 1 ? 'multiple' : 'single',
      options: options.map((option) => option.trim()),
      correct,
    };
  }

  function getField(question, field) {
    const key = fieldNames[field].find((name) => Object.hasOwn(question, name));
    return key === undefined ? undefined : question[key];
  }

  function normalizeJsonQuestion(question, index) {
    const location = `第 ${index + 1} 题`;
    if (!question || typeof question !== 'object' || Array.isArray(question)) {
      fail(location, '每题需要一个对象。');
    }

    let options = getField(question, 'options');
    if (options && typeof options === 'object' && !Array.isArray(options)) {
      const entries = Object.entries(options);
      if (entries.some(([label]) => optionIndex(label) < 0)) {
        fail(location, '选项对象的键应为 A、B、C 等字母。');
      }
      options = orderedOptions(entries, location);
    }

    return normalizeQuestion({
      stem: getField(question, 'stem'),
      type: getField(question, 'type'),
      options,
      answer: getField(question, 'answer'),
      explanation: getField(question, 'explanation'),
    }, location);
  }

  function readJson(text, allowEmpty) {
    let value;
    try {
      value = JSON.parse(text);
    } catch {
      throw new Error('JSON 格式有误，请检查引号、逗号和括号。');
    }

    const questions = Array.isArray(value) ? value : value?.questions;
    if (!Array.isArray(questions) || (!allowEmpty && questions.length === 0)) {
      throw new Error('JSON 题库应为非空的题目数组，也可放在 questions 字段中。');
    }
    return questions.map(normalizeJsonQuestion);
  }

  function csvRows(text) {
    const source = text.replace(/\r\n?/g, '\n');
    const rows = [];
    let row = [];
    let field = '';
    let line = 1;
    let rowLine = 1;
    let inQuotes = false;
    let closedQuote = false;

    function finishField() {
      row.push(field);
      field = '';
      closedQuote = false;
    }

    function finishRow() {
      finishField();
      if (row.some((value) => value.trim())) rows.push({ values: row, line: rowLine });
      row = [];
    }

    for (let index = 0; index < source.length; index += 1) {
      const character = source[index];
      if (inQuotes) {
        if (character === '"' && source[index + 1] === '"') {
          field += '"';
          index += 1;
        } else if (character === '"') {
          inQuotes = false;
          closedQuote = true;
        } else {
          field += character;
          if (character === '\n') line += 1;
        }
      } else if (character === ',') {
        finishField();
      } else if (character === '\n') {
        finishRow();
        line += 1;
        rowLine = line;
      } else if (character === '"' && !closedQuote && field === '') {
        inQuotes = true;
      } else if (character === '"' || (closedQuote && !/[ \t]/.test(character))) {
        fail(`CSV 第 ${line} 行`, '引号格式有误。包含逗号、换行或引号的内容需要用双引号包围。');
      } else if (!closedQuote) {
        field += character;
      }
    }

    if (inQuotes) fail(`CSV 第 ${rowLine} 行`, '引号未闭合。');
    finishRow();
    return rows;
  }

  function csvColumn(headers, field, location) {
    const indices = headers.flatMap((name, index) => fieldNames[field].includes(name) ? [index] : []);
    if (indices.length > 1) fail(location, `“${fieldNames[field].at(-1)}”列重复出现。`);
    return indices[0] ?? -1;
  }

  function readCsv(text, allowEmpty) {
    const [header, ...rows] = csvRows(text);
    if (!header || (!allowEmpty && rows.length === 0)) throw new Error('CSV 需要一行表头和至少一道题。');

    const location = `CSV 第 ${header.line} 行`;
    const headers = header.values.map((value) => value.trim().normalize('NFKC').toLowerCase());
    const stemColumn = csvColumn(headers, 'stem', location);
    const typeColumn = csvColumn(headers, 'type', location);
    const answerColumn = csvColumn(headers, 'answer', location);
    const explanationColumn = csvColumn(headers, 'explanation', location);
    const optionColumns = orderedOptions(headers.map((label, index) => [label, index]), location);
    if (stemColumn < 0 || answerColumn < 0) {
      fail(location, '表头需要包含题目和答案。');
    }

    return rows.map(({ values, line }) => {
      const rowLocation = `CSV 第 ${line} 行`;
      if (values.slice(headers.length).some((value) => value.trim())) {
        fail(rowLocation, '数据列多于表头。内容中的逗号需要放在双引号内。');
      }

      const options = optionColumns.map((index) => values[index] ?? '');
      const lastOption = options.findLastIndex((option) => option.trim());
      return normalizeQuestion({
        stem: values[stemColumn],
        type: values[typeColumn],
        options: options.slice(0, lastOption + 1),
        answer: values[answerColumn],
        explanation: values[explanationColumn],
      }, rowLocation);
    });
  }

  function parse(text, filename, { allowEmpty = false } = {}) {
    const content = text.replace(/^\uFEFF/, '');
    if (!content.trim()) throw new Error('题库文件为空。');
    if (/\.json$/i.test(filename)) return readJson(content, allowEmpty);
    if (/\.csv$/i.test(filename)) return readCsv(content, allowEmpty);
    throw new Error('请选择 UTF-8 编码的 JSON 或 CSV 文件。');
  }

  window.QuestionBank = { parse };
})();
