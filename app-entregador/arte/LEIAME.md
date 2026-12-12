# Arte do Regem Entregador

O ícone e a imagem de destaque da Google Play, desenhados à mão em SVG/HTML: o R em órbita da marca
(`frontend/src/components/brand/regem-mark.tsx`) com um alfinete de mapa no lugar do nó dourado.

| Arquivo | O que é | Sai em |
|---|---|---|
| `cheio.svg` | o ícone da Play, quadrado inteiro (a Play arredonda) | 512 × 512 |
| `legado.svg` | o ícone do celular antes do Android 8 (cantos redondos, como o do atendimento) | `mipmap-*/ic_launcher.png` |
| `frente.svg` | a frente do ícone adaptável (108 dp; o desenho cabe na área segura de 66 dp) | `mipmap-*/ic_launcher_foreground.png` |
| `mono.svg` | a versão de uma cor só (ícones com tema, Android 13+) | `mipmap-*/ic_launcher_monochrome.png` |
| `destaque.html` | a imagem de destaque da Play | 1024 × 500 |

Para gerar de novo (Git Bash, Chrome instalado): `bash todos.sh` (os ícones, em `saida/`) e `bash destaque.sh`.
Depois copie os `legado-*`, `frente-*` e `mono-*` para os `mipmap-*` de `android/app/src/main/res/`. O fundo do ícone
adaptável é a cor `ic_launcher_background` (`values/ic_launcher_background.xml`).

O Chrome sem janela tem largura mínima de janela (~500 px): o `gerar.sh` fixa o tamanho em pixels no SVG antes de
desenhar, senão os tamanhos pequenos saem deslocados.
