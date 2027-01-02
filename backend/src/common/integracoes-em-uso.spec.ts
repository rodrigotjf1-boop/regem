import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { PRECOS_POR_MILHAO } from '../modules/ia/ia.regras';
import { INTEGRACOES_EM_USO, MODELO_NO_CODIGO, VERSAO_DA_GRAPH_NO_CODIGO } from './integracoes-em-uso';

// O inventário da vigilância de dependências (F3, parte 2) contra o código de verdade: mudar uma versão de API ou um
// modelo de IA passa pelo inventário — senão este teste acusa.
const SRC = join(__dirname, '..');

function arquivosDoCodigo(dir: string, fora: string[] = []): string[] {
  for (const nome of readdirSync(dir)) {
    const caminho = join(dir, nome);
    if (statSync(caminho).isDirectory()) arquivosDoCodigo(caminho, fora);
    else if (nome.endsWith('.ts') && !nome.endsWith('.spec.ts') && !nome.endsWith('.teste-spec.ts')) fora.push(caminho);
  }
  return fora;
}

const CODIGO = arquivosDoCodigo(SRC).map((c) => ({ arquivo: relative(SRC, c).split(sep).join('/'), texto: readFileSync(c, 'utf8') }));

describe('o inventário das integrações em uso', () => {
  it('toda versão da Graph API escrita no código é a do inventário, e só nos arquivos listados', () => {
    const achadas: string[] = [];
    for (const { arquivo, texto } of CODIGO) {
      if (arquivo === 'common/integracoes-em-uso.ts') continue;
      for (const m of texto.matchAll(VERSAO_DA_GRAPH_NO_CODIGO)) {
        const versao = m[1] ?? m[2];
        const dono = INTEGRACOES_EM_USO.find((i) => i.arquivosDaVersao?.includes(arquivo));
        if (!dono) achadas.push(`${arquivo}: ${versao} fora do inventário`);
        else if (dono.versao !== versao) achadas.push(`${arquivo}: ${versao}, o inventário diz ${dono.versao} (${dono.id})`);
      }
    }
    expect(achadas).toEqual([]);
  });

  it('cada arquivo listado ainda tem a versão (o inventário não fica velho)', () => {
    for (const i of INTEGRACOES_EM_USO.filter((x) => x.versao)) {
      for (const arquivo of i.arquivosDaVersao ?? []) {
        const texto = CODIGO.find((c) => c.arquivo === arquivo)?.texto ?? '';
        expect({ arquivo, temAVersao: texto.includes(i.versao!) }).toEqual({ arquivo, temAVersao: true });
      }
    }
  });

  it('todo modelo de IA usado no código está no inventário e tem preço na tabela do "IA e uso"', () => {
    const doInventario = INTEGRACOES_EM_USO.flatMap((i) => i.modelos ?? []);
    const usados = new Set<string>();
    for (const { arquivo, texto } of CODIGO) {
      if (arquivo === 'common/integracoes-em-uso.ts') continue;
      for (const m of texto.matchAll(MODELO_NO_CODIGO)) usados.add(m[1]);
    }
    expect(usados.size).toBeGreaterThan(0);
    for (const modelo of usados) {
      expect({ modelo, noInventario: doInventario.includes(modelo), comPreco: !!PRECOS_POR_MILHAO[modelo] }).toEqual({ modelo, noInventario: true, comPreco: true });
    }
  });

  it('cada endereço base do inventário ainda é chamado pelo código', () => {
    for (const i of INTEGRACOES_EM_USO.filter((x) => x.base)) {
      const usa = CODIGO.some(({ arquivo, texto }) => arquivo !== 'common/integracoes-em-uso.ts' && texto.includes(i.base!));
      expect({ id: i.id, usa }).toEqual({ id: i.id, usa: true });
    }
  });

  it('ids únicos e cada um com nome, tipo e o que usamos', () => {
    const ids = INTEGRACOES_EM_USO.map((i) => i.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const i of INTEGRACOES_EM_USO) expect(i.nome && i.tipo && i.usamos).toBeTruthy();
  });

  // ERR-2148: o Flutter do PC subiu, e o APK parou porque o Gradle dos apps ficou abaixo do mínimo dele. O Flutter novo entra aqui com os
  // mínimos que estão em C:\flutter\packages\flutter_tools\gradle\src\main\kotlin\DependencyVersionChecker.kt (`error…Version`).
  const MINIMOS_DO_FLUTTER: Record<string, { gradle: string; agp: string; kotlin: string }> = {
    '3.50.3': { gradle: '9.3.1', agp: '9.1.1', kotlin: '2.4.10' },
  };
  const RAIZ = join(SRC, '..', '..');
  const doApp = (app: string, arquivo: string, acha: RegExp) => acha.exec(readFileSync(join(RAIZ, app, 'android', arquivo), 'utf8'))?.[1] ?? 'não achei';
  const pelaVersao = (a: string, b: string) => a.localeCompare(b, 'en', { numeric: true });
  const flutter = INTEGRACOES_EM_USO.find((i) => i.id === 'flutter')!.versaoEmUso!;

  it.each(['app-atendimento', 'app-entregador', 'app-mister'])('%s: o Gradle, o AGP e o Kotlin servem ao Flutter em uso', (app) => {
    const minimo = MINIMOS_DO_FLUTTER[flutter];
    expect({ flutter, comMinimos: !!minimo }).toEqual({ flutter, comMinimos: true });
    const gradle = doApp(app, 'gradle/wrapper/gradle-wrapper.properties', /gradle-([\d.]+)-(?:all|bin)\.zip/);
    const agp = doApp(app, 'settings.gradle.kts', /"com\.android\.application"\) version "([\d.]+)"/);
    const kotlin = doApp(app, 'settings.gradle.kts', /"org\.jetbrains\.kotlin\.android"\) version "([\d.]+)"/);
    expect({ gradle, serve: pelaVersao(gradle, minimo.gradle) >= 0 }).toEqual({ gradle, serve: true });
    expect({ agp, serve: pelaVersao(agp, minimo.agp) >= 0 }).toEqual({ agp, serve: true });
    expect({ kotlin, serve: pelaVersao(kotlin, minimo.kotlin) >= 0 }).toEqual({ kotlin, serve: true });
  });

  it('o Flutter anotado é o mesmo do app do iPhone, gerado no GitHub', () => {
    const ios = readFileSync(join(RAIZ, '.github', 'workflows', 'ios-entregador.yml'), 'utf8');
    expect(/FLUTTER_VERSAO: '([\d.]+)'/.exec(ios)?.[1]).toBe(flutter);
  });
});
