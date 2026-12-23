// Deterministic in-fight character banter & anime-style subtitle lines

const CHAR_LINES = {
  naruto_uzumaki: ['Я никогда не отступаю!', 'Это мой путь ниндзя!', 'Давай проверим, кто сильнее!'],
  sasuke_uchiha: ['Не мешай мне.', 'Я разорву все преграды.', 'Посмотрим, на что ты способен.'],
  itachi_uchiha: ['Ты уже в моей иллюзии.', 'Хватит лишних слов.', 'Сила — не только удар.'],
  madara_uchiha: ['Хочешь потанцевать?', 'Слабые лишь смотрят.', 'Назови своё имя, пока стоишь.'],
  kakashi_hatake: ['Ну что, не опоздаем?', 'Раскрывать карты сразу — скучно.'],
  ichigo_kurosaki: ['Я защищу всех, кто за спиной.', 'Рассеку одним взмахом!'],
  sosuke_aizen: ['Ты слишком предсказуем.', 'Восхитительно. Всё по плану.'],
  satoru_gojo: ['Не переживай, я сильнейший.', 'Ближе? Не получится.', 'Давай немного разомнёмся.'],
  ryomen_sukuna: ['Знай своё место, смертный.', 'Покажи мне настоящую битву.', 'Опусти голову.'],
  yuji_itadori: ['Я не сдамся, пока дышу!', 'За всех, кто верит в меня!'],
  toji_fushiguro: ['Деньги вперёд, разговоры потом.', 'Чистый расчёт и сталь.'],
  light_yagami: ['Я уже всё просчитал.', 'Эта победа — закономерность.', 'Ты ошибся на шаг.'],
  l_lawliet: ['Вероятность твоей победы падает.', 'Интересная деталь...', 'Я проверю эту гипотезу.'],
  eren_yeager: ['Я буду идти вперёд.', 'Свобода стоит любой цены.', 'Борись, или проиграешь!'],
  levi_ackerman: ['Не тяни время.', 'Один чистый разрез — и всё.', 'Отдай приказ или уйди с дороги.'],
  erwin_smith: ['Вперёд! Не оглядываться!', 'Ставим всё на один бросок.'],
  mikasa_ackerman: ['Я не позволю ему упасть.', 'Уйди с дороги.'],
  saitama: ['Опять на один удар?', 'Ладно, поскорее бы домой.', 'Ну, поехали.'],
  garou: ['Время охоты на героев.', 'Я сломаю твою стойку.'],
  mumen_rider: ['Неважно, есть ли шанс! Я встану!', 'Я не сбегу с этой арены!'],
  all_might: ['Не бойся. Потому что я здесь!', 'Плюс Ультра!'],
  izuku_midoriya: ['Я не упущу этот шанс!', 'На полную мощь!'],
  katsuki_bakugo: ['С дороги, статист!', 'Взорву тебя к чертям!'],
  subaru_natsuki: ['Я уже видел этот исход!', 'Даже если упаду — вернусь!'],
  reinhard_rezero: ['Меч сам выберет момент.', 'Честь превыше всего.'],
  sung_jinwoo: ['Встань.', 'Ты выбрал не ту тень.', 'Уровень растёт прямо сейчас.'],
  senku_ishigami: ['На десять миллиардов процентов уверен.', 'Чистая наука, ничего личного.'],
  lelouch_lamperouge: ['Я разрушу и создам заново.', 'Повинуйся моему расчёту.'],
  ainz_ooal_gown: ['Всё идёт по великому плану.', 'Не недооценивай Назарик.'],
  rimuru_tempest: ['Давай обойдёмся без лишних жертв?', 'Анализ завершён.'],
  tanjiro_kamado: ['Держись, дыхание ровно!', 'Я не дам тебе отнять это!'],
  zenitsu_agatsuma: ['Только один удар, но идеальный!', 'Молния уже здесь!'],
  muzan_kibutsuji: ['Жалкое существо.', 'Я сам — абсолютное бедствие.'],
  frieren: ['Мне некуда спешить.', 'Ты открыл защиту на секунду.'],
  killua_zoldyck: ['Слишком медленно.', 'Догони, если сможешь.'],
  gon_freecss: ['Я вложу сюда всё!', 'Не отведу взгляд!'],
  hisoka_morow: ['О, как любопытно...', 'Не ломайся слишком рано.'],
  anya_forger: ['Аня всё знает!', 'Ваку-ваку!'],
  yor_forger: ['Простите, я немного перестаралась.', 'Работа должна быть чистой.'],
  loid_forger: ['Соберись. Операция по плану.', 'Ошибаться нельзя.'],
  maomao: ['Интересная реакция...', 'Яд или лекарство — решу я.'],
  kiyotaka_ayanokoji: ['Исход не меняется.', 'Люди — инструменты расчёта.'],
  rintaro_okabe: ['Таков выбор Врат Штейна!', 'Безумный учёный не сдаётся!'],
  thorfinn: ['У меня нет врагов... но я не отступлю.', 'Смотри в глаза.'],
  askeladd: ['Умнее тот, кто выживет.', 'Лови момент, парень.'],
  mikey_sano: ['Кто хочет попробовать первым?', 'Хватит болтать.'],
  takemichi_hanagaki: ['Я не отступлю, сколько бы раз ни бил!'],
  korosensei: ['Ню-фу-фу, отличный урок!', 'Слишком медленно для моего класса.'],
  rudeus_greyrat: ['Заклинание уже готово.', 'Я больше не убегу.'],
  gabimaru: ['Я просто хочу вернуться домой.', 'Пламя не спрашивает разрешения.'],
};

const RIVAL_PAIRS = [
  ['satoru_gojo', 'ryomen_sukuna', 'Ну что, король проклятий?', 'Спустись с небес, Годжо.'],
  ['naruto_uzumaki', 'sasuke_uchiha', 'Я всё равно тебя остановлю!', 'Тогда покажи свою силу, Наруто.'],
  ['light_yagami', 'l_lawliet', 'Ты уже проиграл, L.', 'Нет, партия только началась.'],
  ['ichigo_kurosaki', 'sosuke_aizen', 'Я разорву твой план!', 'Попробуй, Куросаки Ичиго.'],
  ['eren_yeager', 'levi_ackerman', 'Я пойду до конца.', 'Тогда не мешайся под ногами.'],
  ['tanjiro_kamado', 'muzan_kibutsuji', 'Я остановлю тебя здесь!', 'Глупец, стоящий на пути бури.'],
  ['saitama', 'garou', 'Серьёзно, хватит орать.', 'Сейчас я перепишу правила!'],
  ['gon_freecss', 'hisoka_morow', 'Я не боюсь тебя!', 'Вот этот взгляд я и ждал.'],
  ['thorfinn', 'askeladd', 'Я стал сильнее, Аскеладд.', 'Докажи делом, а не словами.'],
];

const CAT_OPENERS = {
  spd: ['Начнём с темпа!', 'Попробуй успеть.', 'Моргнёшь — проиграешь.'],
  str: ['Принимай в лоб!', 'Один тяжёлый удар.', 'Держи оборону!'],
  agi: ['Попади сначала.', 'Шаг в сторону — и всё.', 'Не уследишь за углом.'],
  iq: ['Я уже вижу твой ход.', 'Ты допустил просчёт.', 'Шах через два хода.'],
  abl: ['Вот мой козырь!', 'Хватит разминки.', 'Полная техника!'],
  sta: ['Посмотрим, кто выстоит.', 'Дыхание решает всё.', 'Не упаду первым.'],
  wil: ['Я не отступлю!', 'Пока стою — бой не окончен.', 'Дух сильнее стали!'],
};

const REPLY_CRIT = ['Прямо в открытую!', 'Вот это пробитие!', 'Не устоял!', 'Хруст на всю арену!'];
const REPLY_DODGE = ['Слишком медленно.', 'Даже не задел.', 'Чистый уход!'];
const REPLY_PARRY = ['Я это читал.', 'Плохой угол!', 'Теперь моя очередь.'];
const REPLY_WILL = ['Я ещё не закончил!', 'Не смей списывать меня!', 'Встаю снова!'];
const REPLY_KO = ['Вот и финал.', 'Бой окончен.', 'Стойка сломана.'];
const SAME_ANIME_LINES = ['Мы снова встретились.', 'Знакомый стиль... не подведу.', 'Среди своих пощады нет.'];

function pick(list, rng) {
  return list[Math.floor(rng() * list.length)];
}

export function buildRoundDialogue(roundCtx, rng) {
  const { roundNum, category, c1, c2, winner, crit1, crit2, dodge1, dodge2, parry1, parry2, willSide, isKo } = roundCtx;
  const lines = [];

  if (!c1 || !c2) return lines;

  // Rivalry pair check on opening / abl / wil
  if (roundNum === 1 || category === 'abl' || category === 'wil') {
    const pair = RIVAL_PAIRS.find(
      ([a, b]) => (c1.id === a && c2.id === b) || (c1.id === b && c2.id === a)
    );
    if (pair) {
      const reversed = c1.id === pair[1];
      lines.push({
        side: 1,
        speaker: c1.nameRu,
        text: reversed ? pair[3] : pair[2],
        beat: 'intro'
      });
      lines.push({
        side: 2,
        speaker: c2.nameRu,
        text: reversed ? pair[2] : pair[3],
        beat: 'reply'
      });
      return lines;
    }
  }

  // Decide who speaks the intro line (lead changes dynamically)
  const introSide = (roundNum === 1 || category === 'wil') ? (winner === 2 ? 2 : 1) : (rng() < 0.5 ? 1 : 2);
  const introChar = introSide === 1 ? c1 : c2;
  const otherChar = introSide === 1 ? c2 : c1;
  const otherSide = introSide === 1 ? 2 : 1;

  const shouldSpeakIntro = roundNum === 1 || category === 'abl' || category === 'wil' || category === 'overtime' || rng() < 0.72;
  if (shouldSpeakIntro) {
    let text = '';
    if (introChar.animeId === otherChar.animeId && rng() < 0.55) {
      text = pick(SAME_ANIME_LINES, rng);
    } else if (CHAR_LINES[introChar.id] && (roundNum === 1 || category === 'abl' || category === 'wil' || rng() < 0.6)) {
      text = pick(CHAR_LINES[introChar.id], rng);
    } else {
      text = pick(CAT_OPENERS[category] || CAT_OPENERS.abl, rng);
    }
    lines.push({ side: introSide, speaker: introChar.nameRu, text, beat: 'intro' });
  }

  // Impact / outcome reaction subtitle
  if (isKo) {
    const winChar = winner === 1 ? c1 : c2;
    lines.push({ side: winner === 1 ? 1 : 2, speaker: winChar.nameRu, text: pick(REPLY_KO, rng), beat: 'ko' });
  } else if (willSide) {
    const wc = willSide === 1 ? c1 : c2;
    lines.push({ side: willSide, speaker: wc.nameRu, text: pick(REPLY_WILL, rng), beat: 'reply' });
  } else if (parry1 || parry2) {
    const ps = parry1 ? 1 : 2;
    lines.push({ side: ps, speaker: (ps === 1 ? c1 : c2).nameRu, text: pick(REPLY_PARRY, rng), beat: 'reply' });
  } else if (dodge1 || dodge2) {
    const ds = dodge1 ? 1 : 2;
    lines.push({ side: ds, speaker: (ds === 1 ? c1 : c2).nameRu, text: pick(REPLY_DODGE, rng), beat: 'reply' });
  } else if (crit1 || crit2) {
    const cs = crit1 ? 1 : 2;
    lines.push({ side: cs, speaker: (cs === 1 ? c1 : c2).nameRu, text: pick(REPLY_CRIT, rng), beat: 'reply' });
  } else if (lines.length === 1 && (category === 'abl' || category === 'wil' || rng() < 0.45)) {
    const replyText = CHAR_LINES[otherChar.id] && rng() < 0.5
      ? pick(CHAR_LINES[otherChar.id], rng)
      : (winner === otherSide ? 'Мой ход!' : 'Не так быстро!');
    lines.push({ side: otherSide, speaker: otherChar.nameRu, text: replyText, beat: 'reply' });
  }

  return lines;
}
