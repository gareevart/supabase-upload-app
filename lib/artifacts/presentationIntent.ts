export function requestsPresentation(input: string) {
  const text = input.trim().toLowerCase();
  const question = /^(?:как|зачем|почему|объясни|расскажи|можно ли|умеешь ли|how|explain|what is)\s/u;
  const negated = /не (?:надо |нужно )?(?:делай|создавай|генерируй|делать|создавать)|(?:do not|don't) (?:create|make)/u;
  if (question.test(text) || negated.test(text)) return false;

  const target = text.match(/презентаци(?:ю|я|и|ей)(?![а-я])|слайд(?:а|ов|ы)?(?![а-я])|\b(?:pptx|powerpoint|presentation|slides?|(?:pitch |slide )?deck)\b/u);
  if (!target) return false;
  const prefix = text.slice(0, target.index);
  // Keep requests for a widget, an outline or copy for a slide in their own mode.
  if (/виджет|\bwidget\b|(?:план|текст|структуру|сценарий|иде[ию]|промпт|код|советы|помощь|заголовок|описание|резюме|таблицу)\s+(?:\S+\s+){0,3}$/u.test(prefix)) return false;
  if (/\b(?:outline|script|prompt|ideas|code|text|help|summary) (?:\S+ ){0,3}$/u.test(prefix)) return false;

  const actionRu = /(?:^|\s)(?:создай|создать|сделай|сделать|собери|собрать|подготовь|подготовить|сформируй|сгенерируй|составь|оформи|напиши|построй|преврати|сверстай|обнови|измени|добавь|переделай|сократи|нужна|нужны|нужен|хочу)(?![а-я])/u;
  const actionEn = /\b(?:make|create|generate|build|prepare|draft|design|produce|need|turn|convert|export|update|revise|add)\b/u;
  return actionRu.test(prefix) || actionEn.test(prefix)
    || /^(?:презентация|слайды|\d+ слайд(?:а|ов)?|pptx|powerpoint|presentation|slides|pitch deck)(?:\s|:|$)/u.test(text);
}
