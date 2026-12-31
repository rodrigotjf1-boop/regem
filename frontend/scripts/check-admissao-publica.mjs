// Confere a página do link seguro da admissão (`/a/<código>`; frente 2 da contratação) sem navegador: a conferência de cada
// passo (`src/components/admissao-publica/estado-do-formulario.ts`) contra a régua do servidor, o corpo do "Mandar tudo para
// a loja" contra os campos que o servidor aceita (`backend/src/modules/admissao/dados-do-link.ts`, lido como TEXTO — o
// arquivo do servidor importa o Nest), as listas iguais nos dois lados, o arquivo antes de mandar, e que nada da página
// guarda dado no aparelho. Mudou uma lista ou um campo lá, este script reprova até mudar aqui.
// Uso: npm run check:admissao-publica
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import ts from 'typescript';

const aqui = dirname(fileURLToPath(import.meta.url));
const src = join(aqui, '..', 'src');
const tmp = mkdtempSync(join(tmpdir(), 'check-admissao-publica-'));
const transpilar = (caminho) =>
  ts.transpileModule(readFileSync(caminho, 'utf8'), { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2020 } })
    .outputText;
writeFileSync(join(tmp, 'br.mjs'), transpilar(join(src, 'lib', 'br.ts')));
writeFileSync(join(tmp, 'valor-digitado.mjs'), transpilar(join(src, 'lib', 'valor-digitado.ts')));
const estado = transpilar(join(src, 'components', 'admissao-publica', 'estado-do-formulario.ts'))
  .replace("'@/lib/br'", "'./br.mjs'")
  .replace("'@/lib/valor-digitado'", "'./valor-digitado.mjs'");
const soltos = [...estado.matchAll(/from ['"]([^'"]+)['"]/g)].map((m) => m[1]).filter((c) => !['./br.mjs', './valor-digitado.mjs'].includes(c));
if (soltos.length) throw new Error(`check:admissao-publica — estado-do-formulario importa ${soltos.join(', ')}: transpile-o junto e troque o caminho`);
writeFileSync(join(tmp, 'estado.mjs'), estado);

// O fim de linha vira LF (no Windows, com autocrlf, a cópia de trabalho vem com CRLF).
const ler = (...partes) => readFileSync(join(...partes), 'utf8').replace(/\r\n/g, '\n');
const servidor = ler(aqui, '..', '..', 'backend', 'src', 'modules', 'admissao', 'dados-do-link.ts');
const listaDoServidor = (re, nome) => {
  const m = servidor.match(re);
  assert.ok(m, `${nome}: não achei no servidor`);
  return [...m[1].matchAll(/'([^']+)'/g)].map((x) => x[1]);
};

let n = 0;
const caso = (nome, fn) => {
  fn();
  n++;
  console.log('  ✓', nome);
};

/** Um CPF de teste com os dígitos certos (nunca de alguém). */
function cpfCom(base9) {
  const d = base9.split('').map(Number);
  const dv = (nums) => {
    const soma = nums.reduce((s, x, i) => s + x * (nums.length + 1 - i), 0);
    const r = (soma * 10) % 11;
    return r === 10 ? 0 : r;
  };
  const d1 = dv(d);
  const d2 = dv([...d, d1]);
  return `${base9}${d1}${d2}`;
}

try {
  const E = await import(pathToFileURL(join(tmp, 'estado.mjs')).href);
  const HOJE = '2026-12-18';
  const CPF = cpfCom('286174935');
  const OUTRO_CPF = cpfCom('473920618');
  const ctx = { hoje: HOJE, documentos: [], frenteEmPdf: false };
  const cheio = (extra = {}) => ({
    ...E.formularioVazio(),
    cpf: `${CPF.slice(0, 3)}.${CPF.slice(3, 6)}.${CPF.slice(6, 9)}-${CPF.slice(9)}`,
    nomeCivil: '  Carla   Souza ',
    sexo: 'F',
    nascimento: '2000-05-10',
    racaCor: '3',
    grauInstr: '07',
    cep: '20000-000',
    ibge: '3304557',
    logradouro: 'Rua do Exemplo',
    numero: '10',
    cidade: 'Rio de Janeiro',
    uf: 'RJ',
    temDeficiencia: 'nao',
    temDependentes: 'nao',
    vt: 'quer',
    vtMeios: ['ônibus'],
    pixTipo: 'cpf',
    pixChave: CPF,
    pixConsentimento: true,
    termo: 'nao',
    ...extra,
  });
  const chaves = (o) => Object.keys(o).sort();

  caso('os passos: 4 no intermitente; na CLT a chave Pix some', () => {
    assert.deepEqual(E.passosDo('intermitente'), ['dados', 'documento', 'pix', 'termo']);
    assert.deepEqual(E.passosDo('clt_5x2'), ['dados', 'documento', 'termo']);
    assert.deepEqual(E.passosDo('clt_12x36'), ['dados', 'documento', 'termo']);
    assert.deepEqual(E.passosDo(null), ['dados', 'documento', 'termo']);
  });

  caso('o passo 1 vazio aponta cada campo obrigatório pelo nome do servidor', () => {
    const e = E.errosDoPasso('dados', E.formularioVazio(), ctx);
    for (const c of ['cpf', 'nomeCivil', 'sexo', 'nascimento', 'racaCor', 'grauInstr', 'endereco.cep', 'endereco.numero', 'endereco.logradouro', 'deficiencia', 'dependentes', 'vt.quer'])
      assert.ok(e[c], `falta o erro de ${c}`);
    assert.equal(e.estadoCivil, undefined, 'o estado civil é opcional');
    assert.equal(e.nomeSocial, undefined, 'o nome social é opcional');
  });

  caso('o passo 1 cheio passa', () => assert.deepEqual(E.errosDoPasso('dados', cheio(), ctx), {}));

  caso('o CPF com dígito errado e o de números repetidos não passam', () => {
    assert.ok(E.errosDoPasso('dados', cheio({ cpf: `${CPF.slice(0, 10)}${(Number(CPF[10]) + 1) % 10}` }), ctx).cpf);
    assert.ok(E.errosDoPasso('dados', cheio({ cpf: '111.111.111-11' }), ctx).cpf);
  });

  caso('o nascimento: menos de 16 anos recusa, 16 no dia passa; futuro e antes de 1900 recusam; 30/02 recusa', () => {
    assert.equal(E.errosDoPasso('dados', cheio({ nascimento: '2010-12-19' }), ctx).nascimento, 'A loja não pode contratar quem tem menos de 16 anos.');
    assert.equal(E.errosDoPasso('dados', cheio({ nascimento: '2010-12-18' }), ctx).nascimento, undefined);
    assert.ok(E.errosDoPasso('dados', cheio({ nascimento: '2026-12-19' }), ctx).nascimento);
    assert.ok(E.errosDoPasso('dados', cheio({ nascimento: '1899-12-31' }), ctx).nascimento);
    assert.ok(E.errosDoPasso('dados', cheio({ nascimento: '2000-02-30' }), ctx).nascimento);
    assert.equal(E.idadeEmAnos('2008-12-19', HOJE), 17);
    assert.equal(E.idadeEmAnos('2008-12-18', HOJE), 18);
  });

  caso('o CEP sem a cidade achada (sem o código do IBGE) pede "Confira o CEP"', () => {
    assert.match(E.errosDoPasso('dados', cheio({ ibge: '' }), ctx)['endereco.cep'], /Confira o CEP/);
    assert.match(E.errosDoPasso('dados', cheio({ cep: '2000' }), ctx)['endereco.cep'], /8 números/);
  });

  caso('deficiência e dependentes: "Tenho" pede o que falta; o "Outra pessoa" pede quem é', () => {
    assert.ok(E.errosDoPasso('dados', cheio({ temDeficiencia: 'sim' }), ctx).deficiencia);
    assert.equal(E.errosDoPasso('dados', cheio({ temDeficiencia: 'sim', deficiencias: ['visual'] }), ctx).deficiencia, undefined);
    assert.ok(E.errosDoPasso('dados', cheio({ temDependentes: 'sim' }), ctx).dependentes);
    const dep = { ...E.dependenteVazio(1), tipo: '99', nome: 'Rui Lima', nascimento: '2015-01-02', cpf: '123' };
    const e = E.errosDoPasso('dados', cheio({ temDependentes: 'sim', dependentes: [dep] }), ctx);
    assert.ok(e['dependentes.0.descricao']);
    assert.ok(e['dependentes.0.cpf']);
    assert.deepEqual(E.errosDoPasso('dados', cheio({ temDependentes: 'sim', dependentes: [{ ...dep, descricao: 'Sobrinho', cpf: '' }] }), ctx), {});
  });

  caso('o vale-transporte: "Quero" pede pelo menos um meio', () => {
    assert.ok(E.errosDoPasso('dados', cheio({ vt: 'quer', vtMeios: [] }), ctx)['vt.meios']);
    assert.deepEqual(E.errosDoPasso('dados', cheio({ vt: 'nao', vtMeios: [] }), ctx), {});
  });

  const COMO_VAI = { vtTempo: '30_60', vtConducoes: '2', vtGasto: '18,40', vtVolta: 'tem' };
  caso('a condução (CV-14): só quando o servidor pede, e só de quem quer o vale', () => {
    const pede = { ...ctx, pedeConducao: true };
    const quatro = ['vt.conducao.conducoes', 'vt.conducao.gastoCentavos', 'vt.conducao.tempo', 'vt.conducao.volta'];
    assert.deepEqual(E.errosDoPasso('dados', cheio(), ctx), {}, 'sem o pedido do servidor, a página é a de antes');
    assert.deepEqual(chaves(E.errosDoPasso('dados', cheio(), pede)), quatro);
    assert.deepEqual(E.errosDoPasso('dados', cheio(COMO_VAI), pede), {});
    assert.deepEqual(E.errosDoPasso('dados', cheio({ vt: 'nao', vtMeios: [] }), pede), {}, 'quem não quer o vale não responde');
    for (const gasto of ['', '0', '0,00', '-5', 'dez', '500,01', '12,3,4'])
      assert.deepEqual(chaves(E.errosDoPasso('dados', cheio({ ...COMO_VAI, vtGasto: gasto }), pede)), ['vt.conducao.gastoCentavos'], `o gasto "${gasto}"`);
    assert.equal(E.gastoEmCentavos('500'), E.MAIOR_GASTO_DO_DIA);
    assert.equal(E.gastoEmCentavos('R$ 9,2'), 920);
    assert.equal(E.passoDoCampo('vt.conducao.gastoCentavos'), 'dados');
  });

  caso('o corpo leva a condução em centavos e em número, só quando pedida', () => {
    assert.deepEqual(E.corpoDoEnvio(cheio(COMO_VAI), 'intermitente', true).vt, {
      quer: true, meios: ['ônibus'], conducao: { tempo: '30_60', conducoes: 2, gastoCentavos: 1840, volta: 'tem' },
    });
    assert.deepEqual(E.corpoDoEnvio(cheio(COMO_VAI), 'intermitente').vt, { quer: true, meios: ['ônibus'] });
    assert.deepEqual(E.corpoDoEnvio(cheio({ ...COMO_VAI, vt: 'nao' }), 'clt_5x2', true).vt, { quer: false, meios: [] });
    assert.deepEqual(
      chaves(E.corpoDoEnvio(cheio(COMO_VAI), 'intermitente', true).vt.conducao),
      listaDoServidor(/soCampos\(v,\s*\[([^\]]*)\],\s*'vt\.conducao'\)/, 'os campos da condução').sort(),
    );
    assert.deepEqual(E.TEMPOS_ATE_A_LOJA.map(([v]) => v), listaDoServidor(/export const TEMPOS_ATE_A_LOJA = \[([^\]]*)\] as const/, 'TEMPOS_ATE_A_LOJA'));
    assert.deepEqual(E.VOLTA_A_NOITE.map(([v]) => v), listaDoServidor(/export const VOLTA_A_NOITE = \[([^\]]*)\] as const/, 'VOLTA_A_NOITE'));
    assert.deepEqual(E.QUANTAS_CONDUCOES.map(([v]) => Number(v)), [1, 2, 3, 4]);
    assert.ok(servidor.includes(`export const MAIOR_GASTO_DO_DIA = 50_000`), 'o teto do gasto é o do servidor');
  });

  caso('o documento: a frente sempre; o verso só quando a frente não é PDF', () => {
    assert.match(E.errosDoPasso('documento', cheio(), ctx).documento, /frente/);
    assert.match(E.errosDoPasso('documento', cheio(), { ...ctx, documentos: ['doc_frente'] }).documento, /verso/);
    assert.deepEqual(E.errosDoPasso('documento', cheio(), { ...ctx, documentos: ['doc_frente'], frenteEmPdf: true }), {});
    assert.deepEqual(E.errosDoPasso('documento', cheio(), { ...ctx, documentos: ['doc_frente', 'doc_verso'] }), {});
  });

  caso('a chave Pix: do tipo certo, a do CPF tem de ser o MESMO CPF, e o consentimento', () => {
    assert.deepEqual(E.errosDoPasso('pix', cheio(), ctx), {});
    assert.equal(E.errosDoPasso('pix', cheio({ pixChave: OUTRO_CPF }), ctx)['pix.chave'], 'A chave tem de ser do seu CPF.');
    assert.ok(E.errosDoPasso('pix', cheio({ pixConsentimento: false }), ctx)['pix.consentimento']);
    assert.deepEqual(E.errosDoPasso('pix', cheio({ pixTipo: 'celular', pixChave: '+55 (21) 99999-1234' }), ctx), {});
    assert.ok(E.errosDoPasso('pix', cheio({ pixTipo: 'celular', pixChave: '(21) 3333-1234' }), ctx)['pix.chave']);
    assert.deepEqual(E.errosDoPasso('pix', cheio({ pixTipo: 'email', pixChave: 'carla@exemplo.com' }), ctx), {});
    assert.ok(E.errosDoPasso('pix', cheio({ pixTipo: 'email', pixChave: 'carla@' }), ctx)['pix.chave']);
    assert.deepEqual(E.errosDoPasso('pix', cheio({ pixTipo: 'aleatoria', pixChave: '123e4567-e89b-42d3-a456-426614174000' }), ctx), {});
    assert.ok(E.errosDoPasso('pix', cheio({ pixTipo: 'aleatoria', pixChave: '123e4567e89b42d3a456426614174000' }), ctx)['pix.chave']);
    assert.ok(E.errosDoPasso('pix', cheio({ pixTipo: '' }), ctx)['pix.tipo']);
  });

  caso('o termo de imagem: uma das duas respostas', () => {
    assert.ok(E.errosDoPasso('termo', cheio({ termo: '' }), ctx).termoImagem);
    assert.deepEqual(E.errosDoPasso('termo', cheio({ termo: 'quero' }), ctx), {});
  });

  caso('o campo recusado pelo servidor leva ao passo dele', () => {
    assert.equal(E.passoDoCampo('documento'), 'documento');
    assert.equal(E.passoDoCampo('pix'), 'pix');
    assert.equal(E.passoDoCampo('pix.chave'), 'pix');
    assert.equal(E.passoDoCampo('termoImagem'), 'termo');
    assert.equal(E.passoDoCampo('endereco.cep'), 'dados');
    assert.equal(E.passoDoCampo('dependentes.0.nome'), 'dados');
    assert.equal(E.passoDoCampo(null), 'dados');
  });

  caso('o corpo do "Mandar tudo" tem SÓ os campos que o servidor aceita (o Pix só no intermitente)', () => {
    const aceitos = listaDoServidor(/soCampos\(\s*corpo,\s*\[([^\]]*)\]/, 'os campos do corpo');
    const intermitente = E.corpoDoEnvio(cheio(), 'intermitente');
    assert.deepEqual(chaves(intermitente), [...aceitos].sort());
    const clt = E.corpoDoEnvio(cheio(), 'clt_5x2');
    assert.equal('pix' in clt, false, 'na CLT a chave Pix não vai');
    assert.deepEqual(chaves(clt), aceitos.filter((c) => c !== 'pix').sort());
    const doEndereco = listaDoServidor(/soCampos\(v,\s*\[([^\]]*)\],\s*'endereco'\)/, 'os campos do endereço');
    assert.deepEqual(chaves(intermitente.endereco), [...doEndereco].sort());
    assert.deepEqual(chaves(intermitente.pix), listaDoServidor(/soCampos\(v,\s*\[([^\]]*)\],\s*'pix'\)/, 'os campos do Pix').sort());
    assert.deepEqual(chaves(E.corpoDoEnvio(cheio(COMO_VAI), 'intermitente', true).vt), listaDoServidor(/soCampos\(v,\s*\[([^\]]*)\],\s*'vt'\)/, 'os campos do VT').sort());
  });

  caso('o corpo vai limpo: CPF só números, nome sem espaço sobrando, o Brasil, os números como número', () => {
    const c = E.corpoDoEnvio(cheio({ estadoCivil: '2', complemento: '  ' }), 'intermitente');
    assert.equal(c.cpf, CPF);
    assert.equal(c.nomeCivil, 'Carla Souza');
    assert.equal(c.nomeSocial, null);
    assert.equal(c.racaCor, 3);
    assert.equal(c.estadoCivil, 2);
    assert.equal(E.corpoDoEnvio(cheio(), 'intermitente').estadoCivil, null);
    assert.equal(c.paisNascimento, '105');
    assert.equal(c.paisNacionalidade, '105');
    assert.equal(c.endereco.cep, '20000000');
    assert.equal(c.endereco.codMunicipio, '3304557');
    assert.equal(c.endereco.complemento, null);
    assert.equal(c.deficiencia, null);
    assert.deepEqual(c.dependentes, []);
    assert.deepEqual(c.pix, { tipo: 'cpf', chave: CPF, consentimento: true });
    assert.deepEqual(c.vt, { quer: true, meios: ['ônibus'] });
    assert.equal(c.termoImagem, false);
    assert.equal(E.corpoDoEnvio(cheio({ pixTipo: 'celular', pixChave: '+55 (21) 99999-1234' }), 'intermitente').pix.chave, '21999991234');
    assert.deepEqual(E.corpoDoEnvio(cheio({ vt: 'nao', vtMeios: ['trem'] }), 'clt_5x2').vt, { quer: false, meios: [] });
  });

  caso('o PIS (frente 3) vai só com os 11 números, e `null` sem ele — o servidor o pede só com o relógio REP-C', () => {
    assert.equal(E.formularioVazio().pis, '');
    assert.equal(E.corpoDoEnvio(cheio(), 'intermitente').pis, null);
    assert.equal(E.corpoDoEnvio(cheio({ pis: '   ' }), 'clt_5x2').pis, null);
    assert.equal(E.corpoDoEnvio(cheio({ pis: '123.45678.90-0' }), 'intermitente').pis, '12345678900');
    assert.ok(servidor.includes("pis(corpo.pis, opcoes.pisObrigatorio === true)"), 'o servidor lê o `pis` do corpo e só o exige com o relógio');
  });

  caso('a deficiência e os dependentes no corpo: os tipos do S-2200; a descrição só no "99"', () => {
    const c = E.corpoDoEnvio(
      cheio({
        temDeficiencia: 'sim',
        deficiencias: ['visual', 'reabilitado'],
        observacaoDeficiencia: ' baixa visão ',
        temDependentes: 'sim',
        dependentes: [
          { ...E.dependenteVazio(1), tipo: '03', nome: 'Ana', nascimento: '2015-01-02', descricao: 'não vai', irrf: true },
          { ...E.dependenteVazio(2), tipo: '99', nome: 'Rui', nascimento: '2016-03-04', descricao: 'Sobrinho' },
        ],
      }),
      'clt_12x36',
    );
    assert.deepEqual(c.deficiencia, { fisica: false, visual: true, auditiva: false, mental: false, intelectual: false, reabilitado: true, observacao: 'baixa visão' });
    const deficienciaAceita = listaDoServidor(/TIPOS_DE_DEFICIENCIA = \[([^\]]*)\]/, 'os tipos de deficiência');
    assert.deepEqual(Object.keys(c.deficiencia).filter((k) => k !== 'observacao').sort(), [...deficienciaAceita].sort());
    assert.equal('descricao' in c.dependentes[0], false);
    assert.equal(c.dependentes[1].descricao, 'Sobrinho');
    assert.equal(c.dependentes[0].cpf, null);
    const doDependente = listaDoServidor(/soCampos\(x,\s*\[([^\]]*)\],\s*onde\)/, 'os campos do dependente');
    assert.deepEqual(chaves(c.dependentes[1]), [...doDependente].sort());
  });

  caso('as listas da tela são as do servidor (meios do VT, UFs, tipos de dependente)', () => {
    assert.deepEqual([...E.MEIOS_DO_VT], listaDoServidor(/export const MEIOS_DO_VT = \[([^\]]*)\] as const/, 'MEIOS_DO_VT'));
    assert.deepEqual([...E.UFS].sort(), listaDoServidor(/export const UFS = \[([^\]]*)\] as const/, 'UFS').sort());
    assert.deepEqual(E.TIPOS_DE_DEPENDENTE.map(([v]) => v), listaDoServidor(/export const TIPOS_DE_DEPENDENTE = \[([^\]]*)\] as const/, 'TIPOS_DE_DEPENDENTE'));
    assert.deepEqual(E.RACAS.map(([v]) => Number(v)), [1, 2, 3, 4, 5], 'o 6 ("não informado") o eSocial recusa');
    assert.deepEqual(E.ESCOLARIDADES.map(([v]) => v), ['01', '02', '03', '04', '05', '06', '07', '08', '09', '10', '11', '12']);
    assert.deepEqual(E.ESTADOS_CIVIS.map(([v]) => Number(v)), [1, 2, 3, 4, 5]);
  });

  caso('o arquivo antes de mandar: até 5 MB, foto ou PDF', () => {
    assert.equal(E.recusaDoArquivo({ size: 5 * 1024 * 1024, type: 'image/jpeg' }), null);
    assert.match(E.recusaDoArquivo({ size: 5 * 1024 * 1024 + 1, type: 'image/jpeg' }), /5 MB/);
    assert.equal(E.recusaDoArquivo({ size: 10, type: 'application/pdf' }), null);
    assert.equal(E.recusaDoArquivo({ size: 10, type: '' }), null, 'sem o tipo, o servidor decide pelos bytes');
    assert.match(E.recusaDoArquivo({ size: 10, type: 'image/heic' }), /JPG/);
    assert.match(E.recusaDoArquivo({ size: 0, type: 'image/png' }), /vazio/);
  });

  caso('nada da página guarda dado no aparelho, e a chamada vai sem a sessão de quem está logado', () => {
    const arquivos = [
      join(src, 'lib', 'api-admissao-publica.ts'),
      join(src, 'app', 'a', '[codigo]', 'page.tsx'),
      join(src, 'app', 'a', '[codigo]', 'layout.tsx'),
      ...readdirSync(join(src, 'components', 'admissao-publica')).map((f) => join(src, 'components', 'admissao-publica', f)),
    ];
    // O código sem os comentários (o comentário pode dizer "nada de localStorage").
    const semComentario = (t) => t.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"`])\/\/.*$/gm, '$1');
    const guarda = /\b(localStorage|sessionStorage|indexedDB|caches)\s*[.[]|document\.cookie|\bopen\(\s*['"]regem/;
    for (const a of arquivos) {
      const t = semComentario(ler(a));
      assert.ok(!guarda.test(t), `${a} guarda dado no aparelho`);
      assert.ok(!/type="password"/.test(t), `${a}: senha não é campo desta página`);
    }
    // A prova de que a régua pega o uso de verdade (e não só passa por não achar nada).
    assert.ok(guarda.test(semComentario("const x = 1; localStorage.setItem('a', 'b');")));
    assert.ok(!guarda.test(semComentario('// nem localStorage nem IndexedDB')));
    const cliente = semComentario(ler(src, 'lib', 'api-admissao-publica.ts'));
    assert.ok(/credentials: 'omit'/.test(cliente), 'a chamada vai sem o cookie da sessão');
    assert.ok(/cache: 'no-store'/.test(cliente), 'a resposta não fica no cache');
    assert.ok(!/getJwt|Authorization|X-Unidade-Id/.test(cliente), 'a página do link não manda a sessão do Regem');
  });

  caso('a página fica fora da busca e não manda o endereço (com o código) a outro site', () => {
    const layout = ler(src, 'app', 'a', '[codigo]', 'layout.tsx');
    assert.match(layout, /robots:\s*\{\s*index:\s*false,\s*follow:\s*false/);
    assert.match(layout, /referrer:\s*'no-referrer'/);
  });

  caso('as datas pelo seletor nativo, com o hoje da loja; a foto pela câmera ou pelo arquivo', () => {
    const dados = ler(src, 'components', 'admissao-publica', 'passo-dados.tsx');
    assert.match(dados, /id="ad-nascimento"\s+type="date"/);
    assert.match(dados, /max=\{hoje\}/);
    const form = ler(src, 'components', 'admissao-publica', 'formulario-da-admissao.tsx');
    assert.match(form, /hojeNaLoja\(\)/);
    const doc = ler(src, 'components', 'admissao-publica', 'passo-documento.tsx');
    assert.match(doc, /capture="environment"/);
    assert.match(doc, /accept="image\/jpeg,image\/png,image\/webp,application\/pdf"/);
  });

  console.log(`check:admissao-publica — ${n} casos ok`);
} finally {
  rmSync(tmp, { recursive: true, force: true });
}
