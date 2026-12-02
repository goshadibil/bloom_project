# Архитектура Bloom Studio

React отображает каталог, черновик, визуализацию и историю согласования. FastAPI проверяет состав по каталогу и пересчитывает цену. SQLAlchemy хранит аккаунты, сессии, изображения и заявки в SQLite. При отправке сохранённый снимок состава и цены фиксируется. Предложения флориста и повторная генерация обновляют историю изображений на основании этого снимка.

Покупатель начинает с анонимного черновика и получает секретную ссылку при отправке. Флорист берёт заявку в работу. Сервер проверяет роль, текущий статус и версию записи перед каждым переходом. Покупатель может согласовать вариант или запросить другую визуализацию. После согласования доступно демооформление. Вход со страницы готового заказа позволяет привязать заявку к аккаунту.

Для защиты используйте два браузера: один для анонимного покупателя и один для флориста. Покажите выбор цветов и оформления, работу ИИ-флориста, отправку заявки, ответ флориста и итоговое подтверждение.

## Изображение для главной страницы

Файл `frontend/public/media/hero-bouquet.jpg` создан встроенным ImageGen. Промт генерации:

> Editorial product photography for a premium Russian florist website. One abundant hand-tied bouquet of pale blush roses, white ranunculus and eucalyptus rising from ivory tissue and tied with a muted rose fabric ribbon, photographed against a deep botanical forest-green studio backdrop with soft directional afternoon window light and subtly textured plaster. Camera front-on, bouquet centered slightly right, all petals visible, bouquet dominates frame and spills softly towards corners. Portrait 4:5 crop with gentle dark falloff, tangible natural texture, visually striking upscale magazine cover, no lettering, no logo, no humans and no additional props.
