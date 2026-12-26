// Custom 3-skill movesets for Siege 1v1 duels (user examples: Gojo Blue/Red/Purple, Naruto Shadow Clones/Bijuu/Tailed Beast Bomb).
// Every character gets 3 canonical or archetype-tailored skills with distinct combat roles.

const SIGNATURE_SKILLS = {
  // Jujutsu Kaisen
  satoru_gojo: [
    { name: 'Синий', kind: 'control', power: 1.05, cd: 1, tag: 'Притяжение', desc: 'Притягивает врага и сбивает защиту' },
    { name: 'Красный', kind: 'burst', power: 1.24, cd: 2, tag: 'Отталкивание', desc: 'Мощный импульс с шансом оглушения' },
    { name: 'Фиолетовый', kind: 'trueDmg', power: 1.56, cd: 3, tag: 'Стирание', desc: 'Игнорирует щиты и наносит чистый урон' }
  ],
  ryomen_sukuna: [
    { name: 'Рассечение', kind: 'multi', power: 1.08, cd: 1, tag: 'Серия', desc: 'Град быстрых режущих ударов' },
    { name: 'Огненная стрела Фуга', kind: 'burst', power: 1.28, cd: 2, tag: 'Пламя', desc: 'Взрывная стрела с ожогом' },
    { name: 'Зловещая Гробница', kind: 'trueDmg', power: 1.58, cd: 3, tag: 'Территория', desc: 'Непрерывные разрезы сквозь броню' }
  ],
  yuji_itadori: [
    { name: 'Дивергентный кулак', kind: 'multi', power: 1.04, cd: 1, tag: 'Двойной удар', desc: 'Задержка проклятой энергии бьет дважды' },
    { name: 'Черная вспышка', kind: 'burst', power: 1.32, cd: 2, tag: 'Крит x2.5', desc: 'Идеальный удар на грани концентрации' },
    { name: 'Кровавое рассечение', kind: 'attack', power: 1.44, cd: 3, tag: 'Финал', desc: 'Жесткий прорыв защиты на воле' }
  ],
  toji_fushiguro: [
    { name: 'Перевернутое копье', kind: 'control', power: 1.12, cd: 1, tag: 'Снятие', desc: 'Гасит баффы и щиты противника' },
    { name: 'Цепь тысячи миль', kind: 'multi', power: 1.24, cd: 2, tag: 'Рывок', desc: 'Молниеносные удары с неожиданных углов' },
    { name: 'Рассекатель душ', kind: 'trueDmg', power: 1.48, cd: 3, tag: 'Чистый урон', desc: 'Атака мимо внешней защиты' }
  ],
  yuta_okkotsu: [
    { name: 'Катаный прорыв', kind: 'attack', power: 1.06, cd: 1, tag: 'Клинок', desc: 'Точный удар усиленный чакрой' },
    { name: 'Призыв Рики', kind: 'shield', power: 1.18, cd: 2, tag: 'Щит + Удар', desc: 'Рика прикрывает и контратакует' },
    { name: 'Чистая любовь', kind: 'beam', power: 1.52, cd: 3, tag: 'Луч', desc: 'Сокрушительный энергетический залп' }
  ],

  // Naruto
  naruto_uzumaki: [
    { name: 'Теневые клоны', kind: 'multi', power: 1.06, cd: 1, tag: 'Серия', desc: 'Наскок со всех сторон толпой клонов' },
    { name: 'Режим Биджу', kind: 'buff', power: 1.18, cd: 2, tag: 'Бафф + Реген', desc: 'Поднимает мощь, щит и восстанавливает HP' },
    { name: 'Бомба Хвостатого', kind: 'beam', power: 1.55, cd: 3, tag: 'Ультиматум', desc: 'Сверхплотный залп чакры Курамы' }
  ],
  sasuke_uchiha: [
    { name: 'Чидори', kind: 'attack', power: 1.10, cd: 1, tag: 'Молния', desc: 'Колющий рывок с высоким критом' },
    { name: 'Аматэрасу', kind: 'control', power: 1.22, cd: 2, tag: 'Ожог', desc: 'Черное пламя сжигает HP каждый обмен' },
    { name: 'Стрела Индры', kind: 'beam', power: 1.52, cd: 3, tag: 'Сусаноо', desc: 'Молниевый залп сквозь оборону' }
  ],
  itachi_uchiha: [
    { name: 'Воронье гендзюцу', kind: 'dodge', power: 1.02, cd: 1, tag: 'Иллюзия', desc: 'Уход в стаю ворон и сбивание прицела' },
    { name: 'Цукуёми', kind: 'control', power: 1.28, cd: 2, tag: 'Подавление', desc: 'Ментальный удар снижает атаку врага' },
    { name: 'Клинок Тоцука', kind: 'trueDmg', power: 1.48, cd: 3, tag: 'Сусаноо', desc: 'Запечатывающий выпад сквозь щиты' }
  ],
  madara_uchiha: [
    { name: 'Огненное уничтожение', kind: 'burst', power: 1.14, cd: 1, tag: 'Огонь', desc: 'Стена пламени на всю арену' },
    { name: 'Лимбо', kind: 'counter', power: 1.26, cd: 2, tag: 'Тень', desc: 'Невидимая тень перехватывает удар' },
    { name: 'Падение метеорита', kind: 'beam', power: 1.56, cd: 3, tag: 'Ультиматум', desc: 'Сокрушительный удар с неба' }
  ],
  kakashi_hatake: [
    { name: 'Райкири', kind: 'attack', power: 1.12, cd: 1, tag: 'Разрез', desc: 'Молниевый прорыв в упор' },
    { name: 'Копия Шарингана', kind: 'counter', power: 1.22, cd: 2, tag: 'Контра', desc: 'Читает прием и возвращает удар' },
    { name: 'Камуи', kind: 'trueDmg', power: 1.48, cd: 3, tag: 'Искажение', desc: 'Игнорирует защиту пространства' }
  ],
  minato_namikaze: [
    { name: 'Расенган', kind: 'attack', power: 1.10, cd: 1, tag: 'Удар', desc: 'Мгновенное появление за спиной' },
    { name: 'Летящий Бог Грома', kind: 'dodge', power: 1.20, cd: 2, tag: 'Телепорт', desc: 'Уход от удара и резкий выпад' },
    { name: 'Вспышка кунаев', kind: 'multi', power: 1.46, cd: 3, tag: 'Серия', desc: 'Безостановочный шквал телепортов' }
  ],

  // Bleach
  ichigo_kurosaki: [
    { name: 'Сюнпо', kind: 'dodge', power: 1.04, cd: 1, tag: 'Рывок', desc: 'Ускорение и вход на ближнюю дистанцию' },
    { name: 'Банкай Тэнса Дзангэцу', kind: 'buff', power: 1.20, cd: 2, tag: 'Бафф', desc: 'Резко разгоняет скорость и урон' },
    { name: 'Гэцуга Тэнсё', kind: 'beam', power: 1.54, cd: 3, tag: 'Волна', desc: 'Колоссальная волна реацу' }
  ],
  sosuke_aizen: [
    { name: 'Кидо Курохицуги', kind: 'burst', power: 1.16, cd: 1, tag: 'Тьма', desc: 'Гравитационный гроб давит противника' },
    { name: 'Кёка Суйгэцу', kind: 'control', power: 1.28, cd: 2, tag: 'Иллюзия', desc: 'Сбивает атаку врага и открывает брешь' },
    { name: 'Эволюция Хогьёку', kind: 'buff', power: 1.48, cd: 3, tag: 'Пробуждение', desc: 'Восстановление и резкий скачок силы' }
  ],
  byakuya_kuchiki: [
    { name: 'Сэнбонзакура', kind: 'multi', power: 1.08, cd: 1, tag: 'Лепестки', desc: 'Сотни лезвий атакуют с разных сторон' },
    { name: 'Данку', kind: 'shield', power: 1.18, cd: 2, tag: 'Щит', desc: 'Стена энергии поглощает тяжелый удар' },
    { name: 'Сэнкей', kind: 'burst', power: 1.48, cd: 3, tag: 'Финал', desc: 'Замкнутый круг клинков без выхода' }
  ],
  kenpachi_zaraki: [
    { name: 'Безумный взмах', kind: 'attack', power: 1.24, cd: 1, tag: 'Сила', desc: 'Тяжелый рубящий удар без защиты' },
    { name: 'Снятие повязки', kind: 'buff', power: 1.25, cd: 2, tag: 'Урон x2', noHeal: true, dmgDouble: true, desc: 'Снимает повязку: урон x2 без лечения' },
    { name: 'Нодзараши', kind: 'burst', power: 1.64, cd: 3, tag: 'Раскол', desc: 'Огромный топор крушит любую броню' }
  ],
  yhwach: [
    { name: 'Хайлиг Пфайль', kind: 'multi', power: 1.12, cd: 1, tag: 'Залп', desc: 'Серия священных стрел' },
    { name: 'Блют Вене', kind: 'shield', power: 1.20, cd: 2, tag: 'Защита', desc: 'Слой реацу резко снижает входящий урон' },
    { name: 'Всевидящий', kind: 'trueDmg', power: 1.56, cd: 3, tag: 'Судьба', desc: 'Переписывает исход обмена' }
  ],

  // One Piece
  monkey_d_luffy: [
    { name: 'Ред Хок', kind: 'attack', power: 1.10, cd: 1, tag: 'Огонь', desc: 'Огненный удар с пробивом' },
    { name: 'Пятый Гир', kind: 'buff', power: 1.24, cd: 2, tag: 'Пробуждение', desc: 'Свободный ритм, бафф и уворот' },
    { name: 'Баджранг Ган', kind: 'burst', power: 1.54, cd: 3, tag: 'Ультиматум', desc: 'Гигантский кулак с королевской волей' }
  ],
  roronoa_zoro: [
    { name: 'Они Гири', kind: 'attack', power: 1.12, cd: 1, tag: 'Рывок', desc: 'Молниеносный встречный разрез' },
    { name: 'Ашура', kind: 'multi', power: 1.28, cd: 2, tag: 'Девять мечей', desc: 'Серия мощных клинковых ударов' },
    { name: 'Царь Ада', kind: 'trueDmg', power: 1.50, cd: 3, tag: 'Воля', desc: 'Королевское покрытие пробивает защиту' }
  ],
  sanji: [
    { name: 'Скай Волк', kind: 'dodge', power: 1.04, cd: 1, tag: 'Воздух', desc: 'Уход вверх с контратакой' },
    { name: 'Дьявольская нога', kind: 'multi', power: 1.24, cd: 2, tag: 'Серия', desc: 'Шквал пылающих ударов' },
    { name: 'Ифрит Джамбе', kind: 'burst', power: 1.48, cd: 3, tag: 'Синий огонь', desc: 'Сверхбыстрый финишер' }
  ],
  shanks: [
    { name: 'Грифон', kind: 'attack', power: 1.14, cd: 1, tag: 'Клинок', desc: 'Чистый разрез королевской волей' },
    { name: 'Убийца наблюдения', kind: 'control', power: 1.24, cd: 2, tag: 'Подавление', desc: 'Гасит уклонение и реакцию врага' },
    { name: 'Божественное отбытие', kind: 'trueDmg', power: 1.56, cd: 3, tag: 'Воля', desc: 'Сокрушительный импульс с разбега' }
  ],
  kaido: [
    { name: 'Боро Брес', kind: 'beam', power: 1.16, cd: 1, tag: 'Дыхание', desc: 'Драконье пламя по всей линии' },
    { name: 'Чешуя дракона', kind: 'shield', power: 1.22, cd: 2, tag: 'Броня', desc: 'Плотная защита режет входящий урон' },
    { name: 'Громовая Багуа', kind: 'burst', power: 1.54, cd: 3, tag: 'Ультиматум', desc: 'Молниевый удар палицей' }
  ],
  edward_newgate: [
    { name: 'Раскол воздуха', kind: 'attack', power: 1.18, cd: 1, tag: 'Удар', desc: 'Трещина пространства вблизи' },
    { name: 'Нагината Муракумогири', kind: 'counter', power: 1.24, cd: 2, tag: 'Контра', desc: 'Жесткий перехват с отдачей' },
    { name: 'Сейсмический удар', kind: 'trueDmg', power: 1.55, cd: 3, tag: 'Землетрясение', desc: 'Ударная волна сквозь щиты' }
  ],
  trafalgar_law: [
    { name: 'Шамблс', kind: 'dodge', power: 1.06, cd: 1, tag: 'Комната', desc: 'Мгновенная перестановка и уход от удара' },
    { name: 'Гамма Нож', kind: 'control', power: 1.28, cd: 2, tag: 'Внутр. урон', desc: 'Поражает изнутри и ослабляет' },
    { name: 'Пункт Вилли', kind: 'trueDmg', power: 1.50, cd: 3, tag: 'Пробуждение', desc: 'Пробивает любую внешнюю броню' }
  ],
  dracule_mihawk: [
    { name: 'Точный парирующий взмах', kind: 'counter', power: 1.12, cd: 1, tag: 'Контра', desc: 'Хладнокровное отражение удара' },
    { name: 'Зеленая дуга Ёру', kind: 'attack', power: 1.26, cd: 2, tag: 'Клинок', desc: 'Дальний разрез черным мечом' },
    { name: 'Тишина охотника', kind: 'trueDmg', power: 1.50, cd: 3, tag: 'Мастерство', desc: 'Безупречный разрез без зазора' }
  ],

  // One Punch Man
  saitama: [
    { name: 'Обычный удар', kind: 'attack', power: 1.38, cd: 1, tag: 'Удар', desc: 'Небрежный взмах с абсурдной отдачей' },
    { name: 'Последовательные удары', kind: 'multi', power: 1.54, cd: 2, tag: 'Серия', desc: 'Шквал кулаков на полной скорости' },
    { name: 'Серьезный удар', kind: 'trueDmg', power: 1.88, cd: 3, tag: 'Серьезно', desc: 'Ударная волна сносит все на пути' }
  ],
  metal_bat: [
    { name: 'Свинг битой', kind: 'attack', power: 1.14, cd: 1, tag: 'Дух', desc: 'Тяжелый удар стальной битой' },
    { name: 'Боевой дух', kind: 'buff', power: 1.22, cd: 2, tag: 'x1.05/удар', noHeal: true, desc: 'Каждый пропущенный удар усиливает урон в 1.05 раза' },
    { name: 'Дикое комбо', kind: 'multi', power: 1.52, cd: 3, tag: 'Разнос', desc: 'Шквал ударов на пределе ярости' }
  ],
  shizuku_murasaki: [
    { name: 'Удар Блинки', kind: 'attack', power: 1.08, cd: 1, tag: 'Пылесос', desc: 'Тяжелый замах призванным пылесосом' },
    { name: 'Втягивание крови', kind: 'control', power: 1.22, cd: 2, tag: 'Выкачка', desc: 'Ослабляет цель и вызывает кровоток' },
    { name: 'Зачистка Паука', kind: 'burst', power: 1.44, cd: 3, tag: 'Нэн', desc: 'Решительная атака из арсенала Труппы' }
  ],
  tonpa: [
    { name: 'Баночка сока', kind: 'control', power: 1.04, cd: 1, tag: 'Слабительное', desc: 'Отравляет и ослабляет соперника' },
    { name: 'Бегство ветерана', kind: 'dodge', power: 1.02, cd: 2, tag: 'Хитрость', desc: 'Уклоняется от прямого удара' },
    { name: '35-я попытка', kind: 'multi', power: 1.24, cd: 3, tag: 'Уловка', desc: 'Серия грязных приемов на экзамене' }
  ],
  garou: [
    { name: 'Поток воды и камня', kind: 'counter', power: 1.12, cd: 1, tag: 'Контра', desc: 'Перенаправляет силу врага обратно' },
    { name: 'Охота на героев', kind: 'buff', power: 1.22, cd: 2, tag: 'Адаптация', desc: 'Разгон скорости и точности в бою' },
    { name: 'Ядерный кулак', kind: 'burst', power: 1.52, cd: 3, tag: 'Финал', desc: 'Космический прорыв обороны' }
  ],
  tatsumaki: [
    { name: 'Психо-бросок', kind: 'control', power: 1.10, cd: 1, tag: 'Телекинез', desc: 'Сбивает стойку и ослабляет атаку' },
    { name: 'Барьер эспера', kind: 'shield', power: 1.22, cd: 2, tag: 'Барьер', desc: 'Плотный телекинетический купол' },
    { name: 'Психический вихрь', kind: 'burst', power: 1.52, cd: 3, tag: 'Давление', desc: 'Сжимает и сокрушает цель' }
  ],
  genos: [
    { name: 'Ракетный наскок', kind: 'attack', power: 1.08, cd: 1, tag: 'Огонь', desc: 'Быстрый вход на тяге' },
    { name: 'Град залпов', kind: 'multi', power: 1.22, cd: 2, tag: 'Серия', desc: 'Очередь энергетических снарядов' },
    { name: 'Испепеление', kind: 'beam', power: 1.46, cd: 3, tag: 'Луч', desc: 'Выстрел на максимальной мощности' }
  ],

  // Demon Slayer
  tanjiro_kamado: [
    { name: 'Водный разрез', kind: 'attack', power: 1.04, cd: 1, tag: 'Вода', desc: 'Гибкая защита и точный взмах' },
    { name: 'Вдох и концентрация', kind: 'buff', power: 1.14, cd: 2, tag: 'Дыхание', desc: 'Выравнивает темп и восстанавливает силы' },
    { name: 'Танец бога огня', kind: 'burst', power: 1.38, cd: 3, tag: 'Солнце', desc: 'Пылающая серия ударов на воле' }
  ],
  kyojuro_rengoku: [
    { name: 'Восходящее пламя', kind: 'attack', power: 1.08, cd: 1, tag: 'Пламя', desc: 'Резкий рубящий подъем' },
    { name: 'Пылающее сердце', kind: 'buff', power: 1.18, cd: 2, tag: 'Воля', desc: 'Поднимает боевой дух и стойкость' },
    { name: 'Девятая форма: Рэнгоку', kind: 'burst', power: 1.44, cd: 3, tag: 'Дракон', desc: 'Решающий рывок сквозь огонь' }
  ],
  zenitsu_agatsuma: [
    { name: 'Раскат грома', kind: 'dodge', power: 1.08, cd: 1, tag: 'Рывок', desc: 'Взрывная скорость на одном шаге' },
    { name: 'Шесть складок', kind: 'multi', power: 1.22, cd: 2, tag: 'Серия', desc: 'Отскоки и удары молнией' },
    { name: 'Пылающий бог грома', kind: 'burst', power: 1.42, cd: 3, tag: 'Молния', desc: 'Финальный рывок на пределе' }
  ],
  yoriichi_tsugikuni: [
    { name: 'Танец солнца', kind: 'multi', power: 1.14, cd: 1, tag: 'Серия', desc: 'Безупречная цепочка форм' },
    { name: 'Прозрачный мир', kind: 'counter', power: 1.26, cd: 2, tag: 'Чтение', desc: 'Предвидит каждый взмах заранее' },
    { name: 'Тринадцатая форма', kind: 'trueDmg', power: 1.54, cd: 3, tag: 'Солнце', desc: 'Безошибочная атака без пауз' }
  ],
  muzan_kibutsuji: [
    { name: 'Костяные хлысты', kind: 'multi', power: 1.12, cd: 1, tag: 'Хлысты', desc: 'Множественные удары по кругу' },
    { name: 'Регенерация прародителя', kind: 'heal', power: 1.16, cd: 2, tag: 'Реген', desc: 'Мгновенно затягивает раны' },
    { name: 'Ударная волна крови', kind: 'control', power: 1.42, cd: 3, tag: 'Кровь', desc: 'Оглушает и отравляет врага' }
  ],
  akaza: [
    { name: 'Воздушная форма', kind: 'attack', power: 1.10, cd: 1, tag: 'Кулак', desc: 'Ударная волна со средней дистанции' },
    { name: 'Компас духа', kind: 'counter', power: 1.24, cd: 2, tag: 'Контра', desc: 'Чувствует жажду боя и отвечает' },
    { name: 'Синий серебряный хаос', kind: 'multi', power: 1.46, cd: 3, tag: 'Шквал', desc: 'Сотни ударов со всех сторон' }
  ],

  // Seven Deadly Sins
  meliodas: [
    { name: 'Адское пламя', kind: 'attack', power: 1.12, cd: 1, tag: 'Тьма', desc: 'Темный разрез с ожогом' },
    { name: 'Полное отражение', kind: 'counter', power: 1.28, cd: 2, tag: 'Отражение', desc: 'Возвращает технику врага в ответ' },
    { name: 'Метка Короля Демонов', kind: 'burst', power: 1.54, cd: 3, tag: 'Тьма', desc: 'Сокрушительный натиск на полной силе' }
  ],
  escanor: [
    { name: 'Ритта', kind: 'attack', power: 1.16, cd: 1, tag: 'Солнце', desc: 'Тяжелый взмах священной секирой' },
    { name: 'Жестокое солнце', kind: 'beam', power: 1.32, cd: 2, tag: 'Сфера', desc: 'Миниатюрное солнце обжигает арену' },
    { name: 'Единственный: Полдень', kind: 'trueDmg', power: 1.58, cd: 3, tag: 'Пик', desc: 'Несокрушимый удар в зените мощи' }
  ],
  ban_sds: [
    { name: 'Грабеж охотника', kind: 'control', power: 1.10, cd: 1, tag: 'Кража', desc: 'Отбирает часть силы и лечится' },
    { name: 'Бессмертное тело', kind: 'heal', power: 1.20, cd: 2, tag: 'Реген', desc: 'Возвращает солидный запас HP' },
    { name: 'Лисий пир', kind: 'multi', power: 1.46, cd: 3, tag: 'Серия', desc: 'Неудержимый град ударов' }
  ],
  merlin_sds: [
    { name: 'Куб абсолюта', kind: 'shield', power: 1.16, cd: 1, tag: 'Куб', desc: 'Поглощает удар магическим кубом' },
    { name: 'Магическая печать', kind: 'control', power: 1.26, cd: 2, tag: 'Блок', desc: 'Снижает эффективность вражеских техник' },
    { name: 'Луч Бесконечности', kind: 'beam', power: 1.50, cd: 3, tag: 'Магия', desc: 'Непрерывный поток чистой маны' }
  ],

  // Konosuba
  kazuma_satou: [
    { name: 'Кража', kind: 'control', power: 1.04, cd: 1, tag: 'Хитрый ход', desc: 'Ломает темп и ослабляет защиту' },
    { name: 'Хитрый отход', kind: 'dodge', power: 1.10, cd: 2, tag: 'Смекалка', desc: 'Уходит от тяжелого удара за счет удачи' },
    { name: 'Вытяжка + Удар', kind: 'burst', power: 1.30, cd: 3, tag: 'Риск', desc: 'Неожиданный розыгрыш на максимальной удаче' }
  ],
  aqua_ksb: [
    { name: 'Удар богини', kind: 'attack', power: 1.00, cd: 1, tag: 'Вода', desc: 'Брызги святой воды с шумом' },
    { name: 'Священное исцеление', kind: 'heal', power: 1.22, cd: 2, tag: 'Реген', desc: 'Восстанавливает много здоровья' },
    { name: 'Очищение', kind: 'beam', power: 1.38, cd: 3, tag: 'Свет', desc: 'Мощная волна против нежити и тьмы' }
  ],
  megumin: [
    { name: 'Посох в стойку', kind: 'buff', power: 1.02, cd: 1, tag: 'Чтение', desc: 'Копит ману для главного выстрела' },
    { name: 'Багровое заклятие', kind: 'shield', power: 1.00, cd: 2, tag: 'Настрой', desc: 'Сдерживает дистанцию перед взрывом' },
    { name: 'Магия Взрыва', kind: 'burst', power: 1.66, cd: 3, tag: 'Взрыв', desc: 'Один титанический залп за огромную цену' }
  ],
  darkness_ksb: [
    { name: 'Промах с размаху', kind: 'attack', power: 0.88, cd: 1, tag: 'Щит', desc: 'Удар неловкий, но держит дистанцию' },
    { name: 'Железный бастион', kind: 'shield', power: 1.24, cd: 2, tag: 'Танк', desc: 'Набирает прочный щит крестоносца' },
    { name: 'Несокрушимая стена', kind: 'buff', power: 1.22, cd: 3, tag: 'Стойкость', desc: 'Принимает урон на себя и восстанавливается' }
  ],
  eris_ksb: [
    { name: 'Счастливый поворот', kind: 'dodge', power: 1.08, cd: 1, tag: 'Удача', desc: 'Судьба отводит удар в сторону' },
    { name: 'Благословение Фортуны', kind: 'buff', power: 1.20, cd: 2, tag: 'Удача 100', desc: 'Поднимает криты и лечит' },
    { name: 'Кара богини', kind: 'beam', power: 1.44, cd: 3, tag: 'Свет', desc: 'Чистый луч благословения' }
  ],

  // Slime / Frieren / Solo Leveling / Overlord / Re:Zero / AoT / HxH / MHA / New Anime
  rimuru_tempest: [
    { name: 'Анализ Мудреца', kind: 'counter', power: 1.12, cd: 1, tag: 'Анализ', desc: 'Перехватывает и разбирает прием' },
    { name: 'Пожиратель Вельзевул', kind: 'heal', power: 1.24, cd: 2, tag: 'Поглощение', desc: 'Поглощает энергию и восстанавливает HP' },
    { name: 'Мегидо', kind: 'trueDmg', power: 1.56, cd: 3, tag: 'Луч', desc: 'Точечные лучи света без промаха' }
  ],
  milim_nava: [
    { name: 'Удар Дракона', kind: 'attack', power: 1.18, cd: 1, tag: 'Сила', desc: 'Огромный напор без тормозов' },
    { name: 'Боевой азарт', kind: 'buff', power: 1.22, cd: 2, tag: 'Разгон', desc: 'Быстро наращивает урон' },
    { name: 'Драго Нова', kind: 'beam', power: 1.58, cd: 3, tag: 'Звезда', desc: 'Луч звездного разрушения' }
  ],
  frieren: [
    { name: 'Защитный барьер', kind: 'shield', power: 1.10, cd: 1, tag: 'Мана', desc: 'Геометрический щит гасит удары' },
    { name: 'Золтраак', kind: 'beam', power: 1.26, cd: 2, tag: 'Магия', desc: 'Классический пробивающий луч' },
    { name: 'Разрушение барьера', kind: 'trueDmg', power: 1.50, cd: 3, tag: 'Эльф', desc: 'Пробивает любую защиту маны' }
  ],
  serie: [
    { name: 'Подавляющая аура', kind: 'control', power: 1.14, cd: 1, tag: 'Мана', desc: 'Ломает уверенность и атаку врага' },
    { name: 'Барьер древних', kind: 'shield', power: 1.22, cd: 2, tag: 'Щит', desc: 'Слой старейшей магии' },
    { name: 'Высшее заклинание', kind: 'trueDmg', power: 1.56, cd: 3, tag: 'Архимаг', desc: 'Неповторимая техника эпох' }
  ],
  sung_jinwoo: [
    { name: 'Власть монарха', kind: 'control', power: 1.12, cd: 1, tag: 'Тени', desc: 'Обездвиживает цель на миг' },
    { name: 'Восстаньте, тени', kind: 'multi', power: 1.26, cd: 2, tag: 'Армия', desc: 'Игрис и Беру бьют вместе' },
    { name: 'Калечение тенью', kind: 'trueDmg', power: 1.54, cd: 3, tag: 'Монарх', desc: 'Серия молниеносных разрезов сквозь броню' }
  ],
  ainz_ooal_gown: [
    { name: 'Хватка сердца', kind: 'control', power: 1.12, cd: 1, tag: 'Дебафф', desc: 'Сбивает темп и ослабляет' },
    { name: 'Тело сияющего берилла', kind: 'shield', power: 1.20, cd: 2, tag: 'Защита', desc: 'Высокоуровневый барьер' },
    { name: 'Цель жизни есть смерть', kind: 'trueDmg', power: 1.54, cd: 3, tag: 'Абсолют', desc: 'Обходит почти любую защиту' }
  ],
  eren_yeager: [
    { name: 'Рывок титана', kind: 'attack', power: 1.08, cd: 1, tag: 'Натиск', desc: 'Тяжелый таран с разгона' },
    { name: 'Затвердевание', kind: 'shield', power: 1.16, cd: 2, tag: 'Броня', desc: 'Укрепляет защиту и кулаки' },
    { name: 'Воля Атакующего', kind: 'burst', power: 1.40, cd: 3, tag: 'Вперед', desc: 'Серия ударов без оглядки назад' }
  ],
  levi_ackerman: [
    { name: 'Вращающийся разрез', kind: 'multi', power: 1.12, cd: 1, tag: 'Клинки', desc: 'Молниеносная спираль вблизи' },
    { name: 'Уход на тросах', kind: 'dodge', power: 1.16, cd: 2, tag: 'Маневр', desc: 'Резкий уход с контратакой' },
    { name: 'Без промаха', kind: 'burst', power: 1.40, cd: 3, tag: 'Точность', desc: 'Точный удар в слабое место' }
  ],
  gon_freecss: [
    { name: 'Камень: Джаджанкен', kind: 'burst', power: 1.16, cd: 1, tag: 'Заряд', desc: 'Прямой сильный кулак' },
    { name: 'Ножницы', kind: 'attack', power: 1.22, cd: 2, tag: 'Нэн', desc: 'Быстрый разрез аурой' },
    { name: 'Клятва воли', kind: 'trueDmg', power: 1.50, cd: 3, tag: 'Предел', desc: 'Удар за счет всего резерва' }
  ],
  killua_zoldyck: [
    { name: 'Удар молнии', kind: 'attack', power: 1.08, cd: 1, tag: 'Ток', desc: 'Короткий разряд с шансом оглушения' },
    { name: 'Вихрь шагов', kind: 'dodge', power: 1.18, cd: 2, tag: 'Скорость', desc: 'Уходит из зоны поражения' },
    { name: 'Божественная скорость', kind: 'multi', power: 1.48, cd: 3, tag: 'Канмуру', desc: 'Мгновенная серия электрических атак' }
  ],
  hisoka_morow: [
    { name: 'Бросок карты', kind: 'attack', power: 1.06, cd: 1, tag: 'Точность', desc: 'Острый дальний выпад' },
    { name: 'Банджи-жвачка', kind: 'counter', power: 1.22, cd: 2, tag: 'Ловушка', desc: 'Оттягивает врага и сбивает атаку' },
    { name: 'Текстура обмана', kind: 'control', power: 1.38, cd: 3, tag: 'Финт', desc: 'Скрытая атака с критом' }
  ],
  meruem: [
    { name: 'Хвост-хлыст', kind: 'attack', power: 1.14, cd: 1, tag: 'Точность', desc: 'Хладнокровный выпад без лишних движений' },
    { name: 'Чтение ритма', kind: 'counter', power: 1.26, cd: 2, tag: 'IQ', desc: 'Предугадывает следующую атаку' },
    { name: 'Гнев короля', kind: 'beam', power: 1.54, cd: 3, tag: 'Нэн', desc: 'Мощнейший направленный всплеск' }
  ],
  all_might: [
    { name: 'Техас Смэш', kind: 'attack', power: 1.14, cd: 1, tag: 'Удар', desc: 'Волна давления от прямого удара' },
    { name: 'Детройт Смэш', kind: 'burst', power: 1.28, cd: 2, tag: 'Напор', desc: 'Сминает оборону' },
    { name: 'Плюс Ультра!', kind: 'trueDmg', power: 1.54, cd: 3, tag: 'Символ', desc: 'Финальный рывок на 120%' }
  ],
  izuku_midoriya: [
    { name: 'Делавер Смэш', kind: 'attack', power: 1.06, cd: 1, tag: 'Импульс', desc: 'Точный воздушный щелчок' },
    { name: 'Черный хлыст', kind: 'control', power: 1.20, cd: 2, tag: 'Захват', desc: 'Ограничивает движение врага' },
    { name: 'Один за Всех: 100%', kind: 'burst', power: 1.48, cd: 3, tag: 'Финал', desc: 'Мощная серия с отдачей' }
  ],
  katsuki_bakugo: [
    { name: 'Оглушающий взрыв', kind: 'control', power: 1.08, cd: 1, tag: 'Вспышка', desc: 'Ослепляет и снижает точность' },
    { name: 'Бронебойный выстрел', kind: 'attack', power: 1.24, cd: 2, tag: 'Пробив', desc: 'Сфокусированный взрыв' },
    { name: 'Удар Гаубицы', kind: 'burst', power: 1.48, cd: 3, tag: 'Взрыв', desc: 'Вращающийся залп в упор' }
  ],
  subaru_natsuki: [
    { name: 'Невидимая рука', kind: 'attack', power: 0.96, cd: 1, tag: 'Тьма', desc: 'Неожиданный удар на воле' },
    { name: 'Стремительный план', kind: 'dodge', power: 1.08, cd: 2, tag: 'Расчет', desc: 'Переживает выпад, зная исход' },
    { name: 'Упорство с нуля', kind: 'heal', power: 1.24, cd: 3, tag: 'Воля 100', desc: 'Отказывается падать и возвращает дух' }
  ],
  reinhard_rezero: [
    { name: 'Божественная защита', kind: 'shield', power: 1.16, cd: 1, tag: 'Защита', desc: 'Почти все промахиваются мимо' },
    { name: 'Благословение ветра', kind: 'dodge', power: 1.24, cd: 2, tag: 'Реакция', desc: 'Идеальный уход и контратака' },
    { name: 'Меч Дракона Рейд', kind: 'trueDmg', power: 1.56, cd: 3, tag: 'Клинок', desc: 'Разрушительный разрез горизонта' }
  ],
  korosensei: [
    { name: 'Сверхзвуковой уход', kind: 'dodge', power: 1.12, cd: 1, tag: '20 Махов', desc: 'Мгновенно уходит от атаки' },
    { name: 'Остаточные образы', kind: 'multi', power: 1.26, cd: 2, tag: 'Скорость', desc: 'Десятки ударов со всех сторон' },
    { name: 'Абсолютная защита', kind: 'shield', power: 1.24, cd: 3, tag: 'Сфера', desc: 'Временно гасит почти весь урон' }
  ],
  momo_ayase: [
    { name: 'Телекинетический толчок', kind: 'attack', power: 1.06, cd: 1, tag: 'Псионика', desc: 'Сбивает атаку врага' },
    { name: 'Захват ауры', kind: 'control', power: 1.18, cd: 2, tag: 'Контроль', desc: 'Удерживает и ослабляет' },
    { name: 'Разрыв барьера', kind: 'burst', power: 1.40, cd: 3, tag: 'Воля', desc: 'Резкий психокинетический взрыв' }
  ],
  ken_takakura_ddd: [
    { name: 'Рывок на максимуме', kind: 'dodge', power: 1.10, cd: 1, tag: 'Скорость', desc: 'Вспышка за спину врага' },
    { name: 'Укус проклятия', kind: 'multi', power: 1.24, cd: 2, tag: 'Серия', desc: 'Скоростная цепочка ударов' },
    { name: 'Полная тяга 100%', kind: 'burst', power: 1.42, cd: 3, tag: 'Предел', desc: 'Все силы в один выпад' }
  ],
  utena_hiiragi: [
    { name: 'Плеть звезд', kind: 'attack', power: 1.06, cd: 1, tag: 'Контроль', desc: 'Хлесткий удар на дистанции' },
    { name: 'Пробуждение азарта', kind: 'buff', power: 1.20, cd: 2, tag: 'Бафф', desc: 'Усиливает урон и напор' },
    { name: 'Королевский натиск', kind: 'burst', power: 1.42, cd: 3, tag: 'Магия', desc: 'Беспощадная серия темной магии' }
  ],
  hitori_gotoh: [
    { name: 'Слив в угол', kind: 'dodge', power: 0.96, cd: 1, tag: 'Уклон', desc: 'Смущение помогает уйти от взгляда' },
    { name: 'Соло на гитаре', kind: 'buff', power: 1.12, cd: 2, tag: 'Воля', desc: 'Внезапная смелость поднимает боевой дух' },
    { name: 'Рок-вспышка', kind: 'burst', power: 1.28, cd: 3, tag: 'Финал', desc: 'Отчаянный рывок на полной громкости' }
  ],
  nana_hiiragi: [
    { name: 'Холодный расчет', kind: 'control', power: 1.08, cd: 1, tag: 'IQ', desc: 'Ловит на ошибке и снижает атаку' },
    { name: 'Подставной маневр', kind: 'dodge', power: 1.12, cd: 2, tag: 'Обман', desc: 'Уходит из-под удара' },
    { name: 'Скрытая ловушка', kind: 'trueDmg', power: 1.38, cd: 3, tag: 'Капкан', desc: 'Выверенная атака мимо защиты' }
  ],
  light_yagami: [
    { name: 'Ложный след', kind: 'control', power: 1.06, cd: 1, tag: 'Тактика', desc: 'Запутывает противника' },
    { name: 'Холодный план', kind: 'buff', power: 1.14, cd: 2, tag: 'IQ', desc: 'Подготовка следующего хода' },
    { name: 'Тетрадь смерти', kind: 'trueDmg', power: 1.50, cd: 3, tag: 'Приговор', desc: 'Неотвратимый удар мимо брони' }
  ],
  l_lawliet: [
    { name: 'Дедукция', kind: 'control', power: 1.08, cd: 1, tag: 'IQ', desc: 'Разбирает стиль и режет атаку' },
    { name: 'Ловушка в эфире', kind: 'counter', power: 1.20, cd: 2, tag: 'Контра', desc: 'Подлавливает на первом шаге' },
    { name: 'Шах и мат', kind: 'trueDmg', power: 1.42, cd: 3, tag: 'Расчет', desc: 'Чистый тактический финишер' }
  ],
  lelouch_lamperouge: [
    { name: 'Шахматная вилка', kind: 'control', power: 1.08, cd: 1, tag: 'IQ', desc: 'Ослабляет противника' },
    { name: 'Оборона рыцаря', kind: 'shield', power: 1.16, cd: 2, tag: 'Щит', desc: 'Выстраивает защиту позиции' },
    { name: 'Приказ Гиаса', kind: 'trueDmg', power: 1.48, cd: 3, tag: 'Гиас', desc: 'Переламывает исход хода' }
  ],
  senku_ishigami: [
    { name: 'Хитрый реагент', kind: 'control', power: 1.06, cd: 1, tag: 'Наука', desc: 'Сбивает атаку химией' },
    { name: 'Броня науки', kind: 'shield', power: 1.14, cd: 2, tag: 'Изобретение', desc: 'Укрепляет защиту' },
    { name: 'Реакция на 10 млрд%', kind: 'burst', power: 1.42, cd: 3, tag: 'Взрыв', desc: 'Точный научный залп' }
  ]
};

const TYPE_SKILL_TEMPLATES = {
  shield: [
    { name: 'Стойкий удар', kind: 'attack', power: 1.02, cd: 1, tag: 'Баланс', desc: 'Надежный выпад из-за щита' },
    { name: 'Плотный барьер', kind: 'shield', power: 1.16, cd: 2, tag: 'Щит', desc: 'Поглощает часть урона' }
  ],
  burst: [
    { name: 'Точный напор', kind: 'attack', power: 1.06, cd: 1, tag: 'Натиск', desc: 'Резкий силовой выпад' },
    { name: 'Разгон энергии', kind: 'buff', power: 1.14, cd: 2, tag: 'Бафф', desc: 'Усиливает следующий удар' }
  ],
  crit: [
    { name: 'Прощупывающий удар', kind: 'attack', power: 1.06, cd: 1, tag: 'Точность', desc: 'Ищет брешь в защите' },
    { name: 'Болевой фокус', kind: 'counter', power: 1.18, cd: 2, tag: 'Крит', desc: 'Повышает шанс критического удара' }
  ],
  blitz: [
    { name: 'Быстрый рывок', kind: 'dodge', power: 1.04, cd: 1, tag: 'Темп', desc: 'Уходит из-под удара и бьет' },
    { name: 'Серия ударов', kind: 'multi', power: 1.20, cd: 2, tag: 'Серия', desc: 'Несколько быстрых попаданий' }
  ],
  counter: [
    { name: 'Защитная стойка', kind: 'shield', power: 1.04, cd: 1, tag: 'Оборона', desc: 'Готовится к ответу' },
    { name: 'Перехват', kind: 'counter', power: 1.22, cd: 2, tag: 'Контра', desc: 'Отражает атаку обратно' }
  ],
  drain: [
    { name: 'Истощающий выпад', kind: 'attack', power: 1.06, cd: 1, tag: 'Урон', desc: 'Подрезает выносливость врага' },
    { name: 'Поглощение сил', kind: 'heal', power: 1.16, cd: 2, tag: 'Вампиризм', desc: 'Частично восстанавливает HP' }
  ],
  regen: [
    { name: 'Выверенный удар', kind: 'attack', power: 1.02, cd: 1, tag: 'Ритм', desc: 'Спокойно удерживает темп' },
    { name: 'Восстановление', kind: 'heal', power: 1.18, cd: 2, tag: 'Реген', desc: 'Затягивает повреждения' }
  ],
  mind: [
    { name: 'Расчет хода', kind: 'control', power: 1.06, cd: 1, tag: 'Тактика', desc: 'Сбивает атаку врага' },
    { name: 'Уход от шаблона', kind: 'dodge', power: 1.14, cd: 2, tag: 'Обман', desc: 'Читает следующий удар' }
  ],
  hax: [
    { name: 'Искажение ритма', kind: 'control', power: 1.08, cd: 1, tag: 'Сбой', desc: 'Нарушает план противника' },
    { name: 'Абсолютная грань', kind: 'shield', power: 1.16, cd: 2, tag: 'Защита', desc: 'Снижает входящий урон' }
  ],
  summon: [
    { name: 'Поддержка союзника', kind: 'multi', power: 1.08, cd: 1, tag: 'Связка', desc: 'Парный выпад по цели' },
    { name: 'Тактическое прикрытие', kind: 'shield', power: 1.14, cd: 2, tag: 'Прикрытие', desc: 'Смягчает встречный удар' }
  ],
  buff: [
    { name: 'Решительный удар', kind: 'attack', power: 1.04, cd: 1, tag: 'Напор', desc: 'Усиливает давление' },
    { name: 'Вспышка духа', kind: 'buff', power: 1.16, cd: 2, tag: 'Бафф', desc: 'Поднимает боевую мощь' }
  ],
  will: [
    { name: 'Упорный шаг', kind: 'attack', power: 1.04, cd: 1, tag: 'Воля', desc: 'Держит строй под давлением' },
    { name: 'Собранность', kind: 'heal', power: 1.14, cd: 2, tag: 'Дыхание', desc: 'Восстанавливает часть сил' }
  ]
};

export function getCustomSkills(char) {
  if (!char) {
    return [
      { name: 'Прямой удар', kind: 'attack', power: 1.0, cd: 1, tag: 'Удар', desc: 'Базовая атака' },
      { name: 'Концентрация', kind: 'buff', power: 1.12, cd: 2, tag: 'Бафф', desc: 'Усиливает удар' },
      { name: 'Решающий прием', kind: 'burst', power: 1.32, cd: 3, tag: 'Финал', desc: 'Финальный выпад' }
    ];
  }
  const sig = SIGNATURE_SKILLS[char.id];
  if (sig) return sig;

  const ab = char.ability || {};
  const abType = ab.type || 'burst';
  const base = TYPE_SKILL_TEMPLATES[abType] || TYPE_SKILL_TEMPLATES.burst;
  const finisherKind = (ab.fx?.trueDmg || 0) > 0
    ? 'trueDmg'
    : abType === 'blitz'
      ? 'multi'
      : abType === 'hax' || abType === 'mind'
        ? 'beam'
        : 'burst';
  const finisherPower = Math.min(1.52, Math.max(1.28, 1.24 + ((char.stats?.abl ?? 40) / 360)));

  return [
    base[0],
    base[1],
    {
      name: ab.name || 'Козырная техника',
      kind: finisherKind,
      power: Number(finisherPower.toFixed(2)),
      cd: 3,
      tag: ab.tag || 'Козырь',
      desc: ab.desc || 'Уникальная способность персонажа'
    }
  ];
}
