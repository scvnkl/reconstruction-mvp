# nit-ascii

Веб-компонент `<nit-ascii scene="board|film|scope" index="0">` — три интерактивных ASCII-этюда (доска, плёнка, спектрометр). Сделан командой в Codex; исходный комплект и задание на перенос — [docs/ascii-etudes.md](../../../../docs/ascii-etudes.md).

Файл `art.js` перенесён без изменений. Он ничего не загружает из сети и регистрирует элемент один раз. В React его подключает `src/app/AsciiEtude.tsx`.
