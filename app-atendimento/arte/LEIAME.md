# Arte do Regem Atendimento

O ícone e a imagem de destaque da Google Play, desenhados à mão em SVG/HTML: o R em órbita da marca
(`frontend/src/components/brand/regem-mark.tsx`) com o nó dourado, o mesmo desenho do ícone que o app já tinha
(`mipmap-*/ic_launcher.png`).

| Arquivo | O que é | Sai em |
|---|---|---|
| `cheio.svg` | o ícone da Play, quadrado inteiro (a Play arredonda) | 512 × 512 |
| `frente.svg` | a frente do ícone adaptável (108 dp; o desenho cabe na área segura de 66 dp) | `mipmap-*/ic_launcher_foreground.png` |
| `mono.svg` | a versão de uma cor só (ícones com tema, Android 13+) | `mipmap-*/ic_launcher_monochrome.png` |
| `destaque.html` | a imagem de destaque da Play | 1024 × 500 |

O ícone do celular antes do Android 8 (`mipmap-*/ic_launcher.png`, cantos redondos) já existia e não muda.

Para gerar de novo (Git Bash, Chrome instalado): `bash todos.sh` (os ícones, em `saida/`) e `bash destaque.sh`.
Depois copie os `frente-*` e `mono-*` para os `mipmap-*` de `android/app/src/main/res/`. O fundo do ícone adaptável é a
cor `ic_launcher_background` (`values/ic_launcher_background.xml`). O ícone de 512 vai à Play em PNG de 32 bits (com o
canal alfa): se o `file saida/play-icone-512.png` mostrar `RGB` em vez de `RGBA`, converta antes de enviar (com o
Pillow: `Image.open(f).convert("RGBA").save(f)`).

O Chrome sem janela tem largura mínima de janela (~500 px): o `gerar.sh` fixa o tamanho em pixels no SVG antes de
desenhar, senão os tamanhos pequenos saem deslocados. A pasta `saida/` e o `perfil-chrome/` não vão ao git.
