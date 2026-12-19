import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  achadosDaFonte,
  achadosDasVersoes,
  achadosDoElectron,
  achadosDoFlutter,
  achadosDoNode,
  achadosDosModelos,
  compararVersoes,
  dataEmIngles,
  lerEstavelDoFlutter,
  lerLinhasDoElectron,
  lerModelosDaAnthropic,
  lerSegurancaDoNode,
  lerVersoesDaGraph,
  linhasQueMudaram,
  trechoDaFonte,
  FONTES_VIGIADAS,
} from './dependencias-fontes';
import {
  ELECTRON_DO_INDICE,
  FLUTTER_DO_INDICE,
  HTML_DA_META,
  JSON_DO_ELECTRON,
  JSON_DO_FLUTTER,
  JSON_DO_NODE,
  MD_COM_O_HAIKU_DEPRECADO,
  MD_DA_ANTHROPIC,
  NODE_DO_INDICE,
} from './dependencias-amostras.teste-spec';
import { INTEGRACOES_EM_USO } from '../../common/integracoes-em-uso';

describe('as fontes vigiadas', () => {
  it('a data em inglês, até a torta da Meta; o resto vira null', () => {
    expect(dataEmIngles('July 29,2028')).toBe('2028-07-29');
    expect(dataEmIngles('February 18, 2026')).toBe('2026-02-18');
    expect(dataEmIngles('Not sooner than October 7, 2027')).toBe('2027-10-07');
    expect(dataEmIngles('TBD')).toBeNull();
    expect(dataEmIngles('Talvez 3, 2027')).toBeNull();
  });

  it('a tabela de versões da Graph API', () => {
    expect(lerVersoesDaGraph(HTML_DA_META)).toEqual([
      { versao: 'v26.0', lancada: '2026-07-29', validaAte: null, textoDaValidade: 'TBD' },
      { versao: 'v25.0', lancada: '2026-02-18', validaAte: '2028-07-29', textoDaValidade: 'July 29,2028' },
      { versao: 'v24.0', lancada: '2025-10-08', validaAte: '2028-02-18', textoDaValidade: 'February 18, 2028' },
    ]);
    expect(lerVersoesDaGraph('<html>sem tabela</html>')).toEqual([]);
  });

  it('a versão em uso: em dia, vencendo (180 dias) e fora da tabela (a Meta atrasa) — nunca "retirada"', () => {
    const a = achadosDasVersoes(lerVersoesDaGraph(HTML_DA_META), '2026-11-15');
    const de = (id: string) => a.find((x) => x.integracao === id)!;
    expect(de('meta-whatsapp')).toMatchObject({ usamos: 'v25.0', situacao: 'em_dia', data: '2028-07-29' });
    expect(de('meta-instagram')).toMatchObject({ usamos: 'v27.0', situacao: 'a_conferir', texto: expect.stringContaining('confirme pela API') });
    expect(achadosDasVersoes(lerVersoesDaGraph(HTML_DA_META), '2028-03-01').find((x) => x.integracao === 'meta-whatsapp')).toMatchObject({ situacao: 'vencendo' });
    expect(achadosDasVersoes(lerVersoesDaGraph(HTML_DA_META), '2028-08-01').find((x) => x.integracao === 'meta-whatsapp')!.texto).toContain('venceu');
  });

  it('a tabela dos modelos da Anthropic e os modelos em uso', () => {
    const l = lerModelosDaAnthropic(MD_DA_ANTHROPIC);
    expect(l.map((x) => x.modelo)).toEqual(['claude-opus-5-5', 'claude-sonnet-5-5', 'claude-sonnet-4-5-20250929', 'claude-haiku-5-5']);
    expect(l[2]).toMatchObject({ situacao: 'Deprecated', deprecadoEm: '2026-09-30', aposentadoriaEm: '2026-11-30', naoAntesDe: false });
    const a = achadosDosModelos(l);
    expect(a.every((x) => x.situacao === 'em_dia')).toBe(true);
    expect(a.find((x) => x.usamos === 'claude-haiku-5-5')!.texto).toContain('não antes de 07/10/2027');
    const deprecado = achadosDosModelos(lerModelosDaAnthropic(MD_COM_O_HAIKU_DEPRECADO));
    expect(deprecado.find((x) => x.usamos === 'claude-haiku-5-5')).toMatchObject({ situacao: 'vencendo', data: '2027-05-01' });
    expect(achadosDosModelos([]).every((x) => x.situacao === 'a_conferir')).toBe(true);
  });

  it('o trecho é só a tabela (o visual da página não conta) e as linhas que mudaram', () => {
    const meta = FONTES_VIGIADAS.find((f) => f.id === 'meta-graph-versoes')!;
    const t1 = trechoDaFonte(meta, `<div class="topo">menu</div>${HTML_DA_META}`);
    const t2 = trechoDaFonte(meta, `<div class="topo novo">outro menu, outro rodapé</div>${HTML_DA_META}`);
    expect(t1).toBe(t2);
    expect(t1).toContain('v25.0 | 2026-02-18 | 2028-07-29');
    expect(trechoDaFonte(meta, '<p>nada</p>')).toBeNull();
    expect(linhasQueMudaram('a\nb\nc', 'a\nc\nd')).toEqual({ saiu: ['b'], entrou: ['d'] });
  });

  // ERR-291 (reincidência de 17/12/2026): os boletins do Node de 10/11 e 07/12 passaram sem ninguém ver.
  it('o índice do Node: a correção de segurança mais nova de cada linha, da 20 em diante (a versão comum não conta)', () => {
    expect(lerSegurancaDoNode(JSON_DO_NODE)).toEqual([
      { linha: 26, versao: '26.15.0', data: '2026-12-07' },
      { linha: 25, versao: '25.8.2', data: '2026-03-24' },
      { linha: 24, versao: '24.24.0', data: '2026-12-07' },
      { linha: 22, versao: '22.24.0', data: '2026-12-07' },
      { linha: 20, versao: '20.20.2', data: '2026-03-24' },
    ]);
    // a ordem do índice não importa; o que não é o índice vira vazio (a fonte fica "não verificada", nunca "em dia")
    expect(lerSegurancaDoNode(JSON.stringify([...NODE_DO_INDICE].reverse()))[2]).toEqual({ linha: 24, versao: '24.24.0', data: '2026-12-07' });
    expect(lerSegurancaDoNode('<html>página de erro</html>')).toEqual([]);
    expect(lerSegurancaDoNode('{"version":"v24.24.0","security":true}')).toEqual([]);
    expect(compararVersoes('24.22.1', '24.24.0')).toBeLessThan(0);
    expect(compararVersoes('24.24.0', '24.9.10')).toBeGreaterThan(0);
    expect(compararVersoes('24.24.0', '24.24.0')).toBe(0);
  });

  it('o Node da nuvem: em dia na correção da linha; abaixo dela (mesmo depois do boletim anterior) pede atenção', () => {
    const l = lerSegurancaDoNode(JSON_DO_NODE);
    expect(achadosDoNode(l, '24.24.0')).toEqual([expect.objectContaining({ integracao: 'node', usamos: '24.24.0', situacao: 'em_dia', data: '2026-12-07' })]);
    expect(achadosDoNode(l, '24.25.1')[0].situacao).toBe('em_dia');
    // a 24.22.1 (a da nuvem antes deste PR) e a 24.23.0 (comum, depois do boletim de 10/11) estão abaixo da 24.24.0
    for (const v of ['24.22.1', '24.22.3', '24.23.0']) {
      const [a] = achadosDoNode(l, v);
      expect([v, a.situacao]).toEqual([v, 'vencendo']);
      expect(a.texto).toContain('24.24.0, de 07/12/2026');
    }
    // a linha 20 em dia com a dela, mas sem correção desde 24/03 enquanto as outras receberam: fim de suporte
    expect(achadosDoNode(l, '20.20.2')[0]).toMatchObject({ situacao: 'vencendo', texto: expect.stringContaining('provável fim de suporte') });
    // linha sem correção nenhuma no índice
    expect(achadosDoNode(l, '19.9.0')[0]).toMatchObject({ situacao: 'a_conferir', data: null });
    // sem o 2º argumento, vale o Node que roda este processo
    expect(achadosDoNode(l)[0].usamos).toBe(process.versions.node);
  });

  it('a fonte do Node: o trecho é uma linha por linha do Node e os achados são da integração "node" do inventário', () => {
    const node = FONTES_VIGIADAS.find((f) => f.id === 'node-versoes')!;
    expect(node).toMatchObject({ url: 'https://nodejs.org/dist/index.json', tipo: 'versoes_node', integracoes: ['node'] });
    expect(INTEGRACOES_EM_USO.find((i) => i.id === 'node')).toMatchObject({ tipo: 'plataforma' });
    expect(trechoDaFonte(node, JSON_DO_NODE)).toBe(
      ['26 | 26.15.0 | 2026-12-07', '25 | 25.8.2 | 2026-03-24', '24 | 24.24.0 | 2026-12-07', '22 | 22.24.0 | 2026-12-07', '20 | 20.20.2 | 2026-03-24'].join('\n'),
    );
    expect(trechoDaFonte(node, '[]')).toBeNull();
    // a versão comum nova não muda o trecho; a correção de segurança nova muda
    const comComum = JSON.stringify([{ version: 'v24.25.0', date: '2026-12-15', security: false }, ...NODE_DO_INDICE]);
    expect(trechoDaFonte(node, comComum)).toBe(trechoDaFonte(node, JSON_DO_NODE));
    const comBoletim = JSON.stringify([{ version: 'v24.25.1', date: '2027-01-12', security: true }, ...NODE_DO_INDICE]);
    expect(linhasQueMudaram(trechoDaFonte(node, JSON_DO_NODE), trechoDaFonte(node, comBoletim))).toEqual({ saiu: ['24 | 24.24.0 | 2026-12-07'], entrou: ['24 | 24.25.1 | 2027-01-12'] });
    expect(achadosDaFonte(node, JSON_DO_NODE, '2026-12-17').map((a) => a.integracao)).toEqual(['node']);
  });

  it('o índice do Electron: a estável mais nova de cada linha (nightly e beta não contam; a ordem do índice não importa)', () => {
    const esperado = [
      { linha: 45, versao: '45.8.2', data: '2026-12-18' },
      { linha: 44, versao: '44.13.3', data: '2026-12-18' },
      { linha: 43, versao: '43.10.1', data: '2026-12-18' },
      { linha: 42, versao: '42.11.18', data: '2026-10-21' },
      { linha: 41, versao: '41.10.7', data: '2026-08-24' },
    ];
    expect(lerLinhasDoElectron(JSON_DO_ELECTRON)).toEqual(esperado);
    expect(lerLinhasDoElectron(JSON.stringify([...ELECTRON_DO_INDICE].reverse()))).toEqual(esperado);
    expect(lerLinhasDoElectron('<html>página de erro</html>')).toEqual([]);
    expect(lerLinhasDoElectron('{"version":"45.8.2"}')).toEqual([]);
    expect(lerLinhasDoElectron('[{"version":"46.0.0-beta.6","date":"2026-12-17"}]')).toEqual([]);
  });

  it('a ponte do chat: a linha com correção está em dia; a que saiu das 3 mais novas pede atenção', () => {
    const l = lerLinhasDoElectron(JSON_DO_ELECTRON);
    for (const linha of [45, 44, 43]) expect([linha, achadosDoElectron(l, linha)[0].situacao]).toEqual([linha, 'em_dia']);
    expect(achadosDoElectron(l, 45)[0]).toMatchObject({ integracao: 'electron', usamos: 'linha 45', data: '2026-12-18', texto: expect.stringContaining('45.8.2, de 18/12/2026') });
    // a 42 recebeu correção até 21/10 e saiu quando a 45 virou estável
    expect(achadosDoElectron(l, 42)[0]).toMatchObject({ situacao: 'vencendo', texto: expect.stringContaining('saiu da correção (só as 3 linhas estáveis mais novas recebem: 45, 44, 43') });
    // a beta (46) ainda não é linha; a linha que nem está no índice fica "a conferir", nunca "em dia"
    expect(achadosDoElectron(l, 46)[0]).toMatchObject({ situacao: 'a_conferir', data: null });
    expect(achadosDoElectron(l, null)[0]).toMatchObject({ situacao: 'a_conferir', usamos: '-' });
    // quando a 46 sair estável, a 43 sai da correção
    const com46 = lerLinhasDoElectron(JSON.stringify([{ version: '46.0.0', date: '2027-01-05' }, ...ELECTRON_DO_INDICE]));
    expect(achadosDoElectron(com46, 43)[0].situacao).toBe('vencendo');
    expect(achadosDoElectron(com46, 45)[0].situacao).toBe('em_dia');
  });

  it('a linha do Electron do inventário é a do ponte-chat/package.json (a ponte não muda de linha sem o vigia saber)', () => {
    const pacote = JSON.parse(readFileSync(join(__dirname, '..', '..', '..', '..', 'ponte-chat', 'package.json'), 'utf8'));
    const versao = String(pacote.devDependencies?.electron ?? pacote.dependencies?.electron ?? '');
    const m = /^\D*(\d+)\./.exec(versao);
    expect(m).not.toBeNull();
    expect(INTEGRACOES_EM_USO.find((i) => i.id === 'electron')?.linhaEmUso).toBe(Number(m![1]));
  });

  it('a fonte do Electron: o trecho é só a lista das linhas com correção — a versão nova da linha não muda, a linha nova muda', () => {
    const el = FONTES_VIGIADAS.find((f) => f.id === 'electron-versoes')!;
    expect(el).toMatchObject({ url: 'https://releases.electronjs.org/releases.json', tipo: 'versoes_electron', integracoes: ['electron'] });
    expect(INTEGRACOES_EM_USO.find((i) => i.id === 'electron')).toMatchObject({ tipo: 'plataforma' });
    expect(trechoDaFonte(el, JSON_DO_ELECTRON)).toBe(['45 | com correção', '44 | com correção', '43 | com correção'].join('\n'));
    expect(trechoDaFonte(el, '[]')).toBeNull();
    const comCorrecao = JSON.stringify([{ version: '45.8.3', date: '2026-12-22' }, ...ELECTRON_DO_INDICE]);
    expect(trechoDaFonte(el, comCorrecao)).toBe(trechoDaFonte(el, JSON_DO_ELECTRON));
    const com46 = JSON.stringify([{ version: '46.0.0', date: '2027-01-05' }, ...ELECTRON_DO_INDICE]);
    expect(linhasQueMudaram(trechoDaFonte(el, JSON_DO_ELECTRON), trechoDaFonte(el, com46))).toEqual({ saiu: ['43 | com correção'], entrou: ['46 | com correção'] });
    expect(achadosDaFonte(el, JSON_DO_ELECTRON, '2026-12-18').map((a) => [a.integracao, a.usamos])).toEqual([['electron', 'linha 45']]);
  });

  it('o índice do Flutter: a estável atual pelo hash do `current_release` (a beta e as estáveis velhas não contam)', () => {
    expect(lerEstavelDoFlutter(JSON_DO_FLUTTER)).toEqual({ versao: '3.50.3', data: '2026-12-10' });
    expect(lerEstavelDoFlutter('<html>página de erro</html>')).toBeNull();
    expect(lerEstavelDoFlutter(JSON.stringify({ ...FLUTTER_DO_INDICE, current_release: { stable: 'nao-esta-na-lista' } }))).toBeNull();
    // o hash da beta no lugar da estável não vale
    expect(lerEstavelDoFlutter(JSON.stringify({ ...FLUTTER_DO_INDICE, current_release: { stable: FLUTTER_DO_INDICE.current_release.beta } }))).toBeNull();
  });

  it('o Flutter dos APKs: na estável atual, em dia; abaixo dela (mesmo na correção anterior), pede atenção; acima, a conferir', () => {
    const e = lerEstavelDoFlutter(JSON_DO_FLUTTER)!;
    expect(achadosDoFlutter(e, '3.50.3')[0]).toMatchObject({ integracao: 'flutter', usamos: '3.50.3', situacao: 'em_dia', data: '2026-12-10' });
    for (const v of ['3.50.2', '3.47.9']) {
      const [a] = achadosDoFlutter(e, v);
      expect([v, a.situacao]).toEqual([v, 'vencendo']);
      expect(a.texto).toContain('a estável atual é a 3.50.3, de 10/12/2026');
    }
    expect(achadosDoFlutter(e, '3.52.0')[0].situacao).toBe('a_conferir');
    expect(achadosDoFlutter(e, null)[0]).toMatchObject({ situacao: 'a_conferir', usamos: '-' });
    // sem o 2º argumento, vale a versão do inventário
    expect(achadosDoFlutter(e)[0].usamos).toBe(INTEGRACOES_EM_USO.find((i) => i.id === 'flutter')?.versaoEmUso);
  });

  it('a fonte do Flutter: o trecho é a linha da estável atual — a correção dentro dela muda o achado, não o trecho', () => {
    const fl = FONTES_VIGIADAS.find((f) => f.id === 'flutter-versoes')!;
    expect(fl).toMatchObject({ url: 'https://storage.googleapis.com/flutter_infra_release/releases/releases_windows.json', tipo: 'versoes_flutter', integracoes: ['flutter'] });
    expect(trechoDaFonte(fl, JSON_DO_FLUTTER)).toBe('estável | 3.50');
    expect(trechoDaFonte(fl, '{}')).toBeNull();
    const correcao = { hash: 'h-3504', channel: 'stable', version: '3.50.4', release_date: '2026-12-20T10:00:00Z' };
    const comCorrecao = JSON.stringify({ ...FLUTTER_DO_INDICE, current_release: { stable: 'h-3504' }, releases: [correcao, ...FLUTTER_DO_INDICE.releases] });
    expect(trechoDaFonte(fl, comCorrecao)).toBe('estável | 3.50');
    expect(achadosDoFlutter(lerEstavelDoFlutter(comCorrecao)!, '3.50.3')[0].situacao).toBe('vencendo');
    expect(achadosDaFonte(fl, '{}', '2026-12-18')).toEqual([]);
    expect(achadosDaFonte(fl, JSON_DO_FLUTTER, '2026-12-18').map((a) => a.integracao)).toEqual(['flutter']);
  });
});
