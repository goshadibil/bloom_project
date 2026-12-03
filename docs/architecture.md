# Архитектура Bloom Studio

React отображает каталог, черновик, визуализацию и историю согласования. FastAPI проверяет состав по каталогу и пересчитывает цену. SQLAlchemy хранит аккаунты, сессии, изображения и заявки в SQLite. При отправке сохранённый снимок состава и цены фиксируется. Предложения флориста и повторная генерация обновляют историю изображений на основании этого снимка.

Покупатель начинает с анонимного черновика и получает секретную ссылку при отправке. Флорист берёт заявку в работу. Сервер проверяет роль, текущий статус и версию записи перед каждым переходом. Покупатель может согласовать вариант или запросить другую визуализацию. После согласования доступно демооформление. Вход со страницы готового заказа позволяет привязать заявку к аккаунту.

Для защиты используйте два браузера: один для анонимного покупателя и один для флориста. Покажите выбор цветов и оформления, работу ИИ-флориста, отправку заявки, ответ флориста и итоговое подтверждение.

## Изображения каталога и главной страницы

Встроенный ImageGen создал фотографию для главной страницы и два листа с фотографиями на прозрачном фоне. Изображения для каталога и вазы используют одни и те же WebP-файлы. Координаты каждого оттенка заданы в `frontend/src/BouquetArt.tsx`. Локальный предпросмотр не обращается к API изображений.

Промт для `frontend/public/media/hero-bouquet.jpg`:

> Editorial product photography, tall 4:5 hero image for an original Russian florist site Bloom Studio. Hand-tied bouquet of pink and creamy white roses and pale blue hydrangeas with sparse eucalyptus, neatly wrapped in soft ivory matte tissue with one subtle muted terracotta silk ribbon. Single bouquet occupies most of frame. Minimal cool-white and pale blue-grey studio backdrop and plinth, sunny diffuse window light, natural shadows. Photorealistic botanical textures, serene upscale retail aesthetic. Subject centered. No text, logo, border, or people.

Промт для `frontend/public/media/flowers-a.webp`:

> Generate ONE technical sprite-sheet asset for a flower shop. Photorealistic macro studio product CUTOUTS of SINGLE STEMS, true transparent background (no visible checkerboard, tiles, shadows or gridlines). A rigorously regular 4-column by 3-row contact sheet, all 12 equal cells and each centered independently. Each cutout fits comfortably in its own cell, generous identical transparent gutters on all sides. Stem has a full beautiful blossom at the top third of its cell and ends above bottom margin, natural green stem and 1-2 leaves, similar scaling. Never overlap across tiles. Grid true from canvas top-left with centers at 12.5%,37.5%,62.5%,87.5% of width and 16.7%,50%,83.3% height. Row 1 exactly left to right: soft pink garden ROSE, cream-white garden ROSE, deep burgundy garden ROSE, blush pink open PEONY. Row 2 left to right: creamy white open PEONY, pink TULIP, golden yellow TULIP, creamy white many-petalled CHRYSANTHEMUM. Row 3 left to right: yellow many-petalled CHRYSANTHEMUM, white DAISY with a yellow center, powder blue HYDRANGEA round head, dusty pink HYDRANGEA round head. Photoreal images, no illustrations, no letters, no watermark, no clip art. Exact tile order is critical.

Промт для `frontend/public/media/flowers-b.webp`:

> Create ONE technical sprite-sheet asset for a flower shop. Photorealistic studio product CUTOUTS of single natural upright stems with flowers, actual transparent background, no visible gridlines, tiles, shadows or checkerboard. EXACT 4-column by 3-row contact sheet, twelve equally sized cells; each subject fits entirely within its own cell, generous identical transparent gutters all around. The blossom sits at the top third and stems and leaves go down, centered on its own cell. Exact natural green on foliage. Tile center x at 12.5%,37.5%,62.5%,87.5% and center y at 16.7%,50%,83.3%. Row 1 left to right: pink GERBERA with dark center, yellow GERBERA with dark center, cream white LILY with six pointed petals, soft pink LILY. Row 2 left to right: ivory white LISANTHIUS Eustoma (ruffled cup flower), lavender LISANTHIUS Eustoma, pink ALSTROEMERIA with dark freckles, sunny yellow ALSTROEMERIA with dark freckles. Row 3 left to right: airy white GYPSOPHILA (baby's breath single stem with many small white blossoms), muted sage EUCALYPTUS round leaves sprig, empty tile, empty tile. Photorealism throughout, never a drawing, no lettering or props. Exact species order is essential.

## Эталон итоговой фотографии

Встроенный ImageGen создал эталон `backend/app/assets/bouquet-style.jpg`. Кадр показывает небольшой букет тюльпанов на нейтральном светло-сером фоне. Слегка приподнятый фронтальный ракурс, мягкий рассеянный свет и поля задают стиль итоговой фотографии. Состав заявки и её предпросмотр передаются отдельно.
