// Confere as regras puras do checkout em etapas do cardápio (`components/loja/cardapio/etapas.ts`).
// O frontend não tem runner de testes: este script transpila os dois arquivos com o TypeScript que
// já é dependência do projeto e roda asserts do Node.  Uso: npm run check:etapas
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import ts from 'typescript';

const raiz = join(dirname(fileURLToPath(import.meta.url)), '..', 'src', 'components', 'loja', 'cardapio');
const tmp = mkdtempSync(join(tmpdir(), 'check-etapas-'));
// O `lib/br.ts` vai junto: as etapas conferem o CNPJ com letras pela mesma função da tela (AG0, C4).
const arquivos = [
  ['br', join(raiz, '..', '..', '..', 'lib', 'br.ts')],
  ['tipos-template', join(raiz, 'tipos-template.ts')],
  ['endereco-da-entrega', join(raiz, 'endereco-da-entrega.ts')],
  // A mesma regra no servidor: as duas têm de responder igual (ERR-2008).
  ['endereco-do-servidor', join(raiz, '..', '..', '..', '..', '..', 'backend', 'src', 'modules', 'cardapio', 'endereco-da-entrega.ts')],
  ['bebida-so-retirada', join(raiz, 'bebida-so-retirada.ts')],
  ['valor-digitado', join(raiz, '..', '..', '..', 'lib', 'valor-digitado.ts')],
  ['troco-do-pedido', join(raiz, 'troco-do-pedido.ts')],
  // A conferência do servidor: o que a tela manda nunca pode ser recusado lá (ERR-2187).
  ['dinheiro-do-servidor', join(raiz, '..', '..', '..', '..', '..', 'backend', 'src', 'util', 'dinheiro.ts')],
  ['troco-do-servidor', join(raiz, '..', '..', '..', '..', '..', 'backend', 'src', 'modules', 'cardapio', 'troco-do-checkout.ts')],
  ['etapas', join(raiz, 'etapas.ts')],
  ['endereco-do-caso', join(raiz, '..', '..', '..', 'lib', 'endereco-do-caso.ts')],
  ['bairro-em-parte', join(raiz, 'bairro-em-parte.ts')],
  ['sacola-na-pausa', join(raiz, 'sacola-na-pausa.ts')],
];
for (const [nome, caminho] of arquivos) {
  const js = ts.transpileModule(readFileSync(caminho, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2020 },
  })
    .outputText.replace("'./tipos-template'", "'./tipos-template.mjs'")
    .replace("'./endereco-da-entrega'", "'./endereco-da-entrega.mjs'")
    .replace("'./bebida-so-retirada'", "'./bebida-so-retirada.mjs'")
    .replace("'./troco-do-pedido'", "'./troco-do-pedido.mjs'")
    .replace("'@/lib/valor-digitado'", "'./valor-digitado.mjs'")
    .replace("'../../util/dinheiro'", "'./dinheiro-do-servidor.mjs'")
    .replace("'@/lib/endereco-do-caso'", "'./endereco-do-caso.mjs'")
    .replace("'@/lib/br'", "'./br.mjs'");
  writeFileSync(join(tmp, `${nome}.mjs`), js);
}
const { etapasAtivas, falta, faltaNoPedido, rotuloAvancar, tituloEtapa, foraDaAreaDoRaio, consultaDaRua, chaveDoBairro, pedeBairro } = await import(pathToFileURL(join(tmp, 'etapas.mjs')).href);
const { templateDe, ehTemplate, dadosNaEntrega } = await import(pathToFileURL(join(tmp, 'tipos-template.mjs')).href);
const daTela = await import(pathToFileURL(join(tmp, 'endereco-da-entrega.mjs')).href);
const doServidor = await import(pathToFileURL(join(tmp, 'endereco-do-servidor.mjs')).href);
const bebida = await import(pathToFileURL(join(tmp, 'bebida-so-retirada.mjs')).href);
const troco = await import(pathToFileURL(join(tmp, 'troco-do-pedido.mjs')).href);
const trocoServidor = await import(pathToFileURL(join(tmp, 'troco-do-servidor.mjs')).href);
const emParte = await import(pathToFileURL(join(tmp, 'bairro-em-parte.mjs')).href);
const sacola = await import(pathToFileURL(join(tmp, 'sacola-na-pausa.mjs')).href);

let n = 0;
const caso = (nome, fn) => {
  fn();
  n++;
  console.log('  ✓', nome);
};
const ctx = (p = {}) => ({ template: 'fluxo', mesaDireta: false, isServico: false, isIndustria: false, expresso: false, ...p });
const chkOk = { tipo: 'entrega', bairroId: 'b1', rua: 'Rua A', numero: '10', nome: 'Ana', telefone: '(21) 97777-6666', forma: 'pix', lat: -22.8, lng: -43.2 };
const est = (p = {}, chk = {}) => ({
  template: 'fluxo',
  qtdItens: 2,
  chk: { ...chkOk, ...chk },
  mesaDireta: false,
  isServico: false,
  isIndustria: false,
  areaRaio: false,
  temBairros: true,
  fechadaSemAgenda: false,
  horarioLabel: 'Abre às 18:00',
  precisaAgendar: false,
  tipoDisponivel: true,
  pagamentos: ['pix', 'entrega'],
  formasCartao: ['Credito'],
  ...p,
});

try {
  caso('ERR-2008: a rua com uma letra só ("R", "T") ou só o tipo não fecha o endereço, e a tela responde como o servidor', () => {
    const sem = ['R', 'T', 'r', 'G', ' R ', 'R.', 'Rua', 'RUA ', 'Av', 'Av.', 'Avenida da', 'Travessa', 'Rua do', 'Praça', '-', '.', 'É'];
    const com = ['Rua G', 'R. T', 'Rua E', 'Rua 12', '16', 'Penha', 'Av. Brasil', 'Rua da Paz', 'Travessa São José', 'R 7', 'Estrada do Portela', 'Rua Ó'];
    for (const rua of sem) {
      assert.equal(daTela.ruaEscrita(rua), false, rua);
      assert.deepEqual(falta('entrega', est({}, { rua })), { campo: 'rua', mensagem: 'Escreva o nome da rua completo' }, rua);
    }
    for (const rua of com) {
      assert.equal(daTela.ruaEscrita(rua), true, rua);
      assert.equal(falta('entrega', est({}, { rua })), null, rua);
    }
    for (const rua of [...sem, ...com, '', null, undefined, 7])
      for (const numero of ['', '10', null])
        for (const referencia of ['', 'portão azul', undefined])
          assert.deepEqual(daTela.faltaNoEndereco({ rua, numero, referencia }), doServidor.faltaNoEndereco({ rua, numero, referencia }), String(rua));
  });

  caso('template: valor desconhecido ou layout antigo cai no Regem Fluxo', () => {
    for (const v of ['classic', 'fastfood', 'grid', '', null, undefined, 7]) assert.equal(templateDe(v), 'fluxo');
    for (const v of ['galeria', 'balcao', 'oferta', 'fluxo']) assert.equal(templateDe(v), v);
    assert.equal(ehTemplate('Fluxo'), false);
    assert.equal(dadosNaEntrega('balcao'), false);
    assert.equal(dadosNaEntrega('galeria'), true);
  });

  caso('etapas: 3 nos templates com dados na entrega, 4 no Balcão', () => {
    assert.deepEqual(etapasAtivas(ctx({ template: 'galeria' })), ['sacola', 'entrega', 'pagamento']);
    assert.deepEqual(etapasAtivas(ctx({ template: 'oferta' })), ['sacola', 'entrega', 'pagamento']);
    assert.deepEqual(etapasAtivas(ctx()), ['sacola', 'entrega', 'pagamento']);
    assert.deepEqual(etapasAtivas(ctx({ template: 'balcao' })), ['sacola', 'entrega', 'dados', 'pagamento']);
  });

  caso('etapas: mesa só tem a Sacola; expresso é Sacola → Revisar; indústria não tem pagamento', () => {
    assert.deepEqual(etapasAtivas(ctx({ mesaDireta: true, expresso: true })), ['sacola']);
    assert.deepEqual(etapasAtivas(ctx({ expresso: true })), ['sacola', 'revisar']);
    assert.deepEqual(etapasAtivas(ctx({ isIndustria: true })), ['sacola', 'entrega']);
    assert.deepEqual(etapasAtivas(ctx({ template: 'balcao', isIndustria: true })), ['sacola', 'entrega', 'dados']);
  });

  caso('sacola: vazia e loja fechada sem agendamento bloqueiam; fechada com agendamento passa', () => {
    assert.equal(falta('sacola', est({ qtdItens: 0 })).mensagem, 'Sua sacola está vazia');
    assert.equal(falta('sacola', est({ fechadaSemAgenda: true })).mensagem, 'Loja fechada · Abre às 18:00');
    assert.equal(falta('sacola', est({ fechadaSemAgenda: true, horarioLabel: null })).mensagem, 'Loja fechada');
    // Pedidos pausados no painel (mig 392): a mensagem é a da pausa, sem o "Loja fechada ·" na frente.
    assert.equal(
      falta('sacola', est({ fechadaSemAgenda: true, pausada: true, horarioLabel: 'Pedidos pausados até 21:40' })).mensagem,
      'Pedidos pausados até 21:40',
    );
    assert.equal(falta('sacola', est()), null);
  });

  caso('entrega por bairro: bairro → rua, na ordem da tela; número não é exigido', () => {
    assert.equal(falta('entrega', est({}, { bairroId: '' })).campo, 'bairroId');
    assert.equal(falta('entrega', est({ temBairros: false }, { bairroId: '' })).mensagem, 'Esta loja ainda não tem área de entrega');
    assert.equal(falta('entrega', est({}, { rua: '  ' })).campo, 'rua');
    // sem o número, só com o complemento (a casa sem número)
    assert.equal(falta('entrega', est({}, { numero: '' })).campo, 'numero');
    assert.equal(falta('entrega', est({}, { numero: '', referencia: 'Lote 7, portão azul' })), null);
    assert.equal(falta('revisar', est({}, { numero: '' })).campo, 'numero');
  });

  caso('entrega por raio: não pede bairro, pede a localização', () => {
    assert.equal(falta('entrega', est({ areaRaio: true }, { bairroId: '' })), null);
    assert.equal(falta('entrega', est({ areaRaio: true }, { bairroId: '', lat: '', lng: '' })).campo, 'localizacao');
  });

  caso('entrega por área desenhada no mapa (mig 425): fora das áreas e o pedido mínimo da área bloqueiam', () => {
    // No modo mapa a tela também pede a localização (areaRaio = "a entrega sai do ponto").
    assert.equal(falta('entrega', est({ areaRaio: true }, { bairroId: '', lat: '', lng: '' })).campo, 'localizacao');
    const fora = falta('entrega', est({ areaRaio: true, foraDaArea: { mapa: true } }, { bairroId: '' }));
    assert.deepEqual(fora, { campo: 'localizacao', mensagem: 'Não entregamos nesse endereço: ele fica fora da nossa área de entrega' });
    const minimo = falta('entrega', est({ areaRaio: true, minimoDaArea: { minimo: 30 } }, { bairroId: '' }));
    assert.equal(minimo.campo, 'localizacao');
    assert.match(minimo.mensagem, /^Para este endereço, o pedido mínimo é R\$\s30,00 em itens$/);
    assert.equal(falta('entrega', est({ areaRaio: true, foraDaArea: null, minimoDaArea: null }, { bairroId: '' })), null);
    assert.equal(falta('revisar', est({ areaRaio: true, foraDaArea: { mapa: true } }, { bairroId: '' })).campo, 'localizacao');
    assert.equal(falta('entrega', est({ areaRaio: true, foraDaArea: { mapa: true } }, { tipo: 'retirada', bairroId: '' })), null);
  });

  caso('entrega por raio além da maior faixa: bloqueia com a distância e o alcance (ERR-470)', () => {
    // As faixas da loja-piloto (a última, até 1,9 km, é R$ 0) e o pedido #71 a ~119,2 km.
    const raios = [{ ateKm: 0.5, taxa: 5 }, { ateKm: 1, taxa: 5 }, { ateKm: 1.5, taxa: 6 }, { ateKm: 1.9, taxa: 0 }];
    assert.deepEqual(foraDaAreaDoRaio(raios, 119.2), { km: 119.2, ateKm: 1.9 });
    assert.equal(foraDaAreaDoRaio(raios, 1.9), null); // na borda da última faixa ainda entrega
    assert.equal(foraDaAreaDoRaio(raios, 0.3), null);
    assert.equal(foraDaAreaDoRaio(raios, null), null); // sem localização: a outra regra pede a localização
    assert.equal(foraDaAreaDoRaio([], 50), null); // sem faixa válida: nada a conferir aqui
    assert.equal(foraDaAreaDoRaio([{ ateKm: 'x' }, { ateKm: 3 }], 3.5).ateKm, 3); // faixa inválida não conta; a ordem não importa
    const f = falta('entrega', est({ areaRaio: true, foraDaArea: foraDaAreaDoRaio(raios, 119.2) }, { bairroId: '' }));
    assert.equal(f.campo, 'localizacao');
    assert.equal(f.mensagem, 'Não entregamos nesse endereço: ele fica a ~119,2 km, e a entrega vai até 1,9 km');
    assert.equal(falta('entrega', est({ areaRaio: true, foraDaArea: null }, { bairroId: '' })), null);
    // O revisar (expresso) também para nela, e a retirada não liga para a distância.
    assert.equal(falta('revisar', est({ areaRaio: true, foraDaArea: { km: 5, ateKm: 2 } }, { bairroId: '' })).campo, 'localizacao');
    assert.equal(falta('entrega', est({ areaRaio: true, foraDaArea: { km: 5, ateKm: 2 } }, { tipo: 'retirada', bairroId: '' })), null);
  });

  caso('retirada não pede endereço; tipo indisponível bloqueia', () => {
    assert.equal(falta('entrega', est({}, { tipo: 'retirada', bairroId: '', rua: '' })), null);
    assert.equal(falta('entrega', est({ tipoDisponivel: false })).mensagem, 'Entrega indisponível agora');
    assert.equal(falta('entrega', est({ tipoDisponivel: false }, { tipo: 'retirada' })).mensagem, 'Retirada indisponível agora');
  });

  caso('agendamento obrigatório quando o pedido é agendado (e nos serviços)', () => {
    assert.equal(falta('entrega', est({ precisaAgendar: true }, { agendamento: '' })).campo, 'agendamento');
    assert.equal(falta('entrega', est({ precisaAgendar: true }, { agendamento: '2026-10-02T19:30' })), null);
    assert.equal(falta('entrega', est({ isServico: true, precisaAgendar: true }, { agendamento: '', bairroId: '', rua: '' })).mensagem, 'Escolha o dia e a hora');
  });

  caso('dados: nome e telefone com DDD; na entrega só nos templates sem a etapa Dados', () => {
    assert.equal(falta('entrega', est({}, { nome: '' })).campo, 'nome');
    assert.equal(falta('entrega', est({}, { telefone: '9777-6666' })).campo, 'telefone');
    assert.equal(falta('entrega', est({ template: 'balcao' }, { nome: '', telefone: '' })), null);
    assert.equal(falta('dados', est({ template: 'balcao' }, { nome: '' })).campo, 'nome');
    assert.equal(falta('dados', est({ mesaDireta: true }, { nome: '', telefone: '' })), null);
  });

  caso('pagamento: forma, bandeira do cartão e documento da nota', () => {
    assert.equal(falta('pagamento', est({}, { forma: '' })).campo, 'forma');
    assert.equal(falta('pagamento', est({ pagamentos: [] }, { forma: '' })), null);
    // Nada a pagar (o prêmio cobriu o pedido — ERR-1978): a forma e o cartão não são pedidos; o CPF da nota continua conferido.
    assert.equal(falta('pagamento', est({ nadaAPagar: true }, { forma: '' })), null);
    assert.equal(falta('pagamento', est({ nadaAPagar: true }, { forma: 'cartao', bandeira: '' })), null);
    assert.equal(falta('pagamento', est({ nadaAPagar: true }, { forma: '', cupomFiscal: true, cpf: '' }))?.campo, 'cpf');
    assert.equal(falta('pagamento', est({ isIndustria: true }, { forma: '' })), null);
    assert.equal(falta('pagamento', est({}, { forma: 'cartao' })).campo, 'bandeira');
    assert.equal(falta('pagamento', est({ formasCartao: [] }, { forma: 'cartao' })), null);
    assert.equal(falta('pagamento', est({}, { cupomFiscal: true, cpf: '123' })).campo, 'cpf');
    assert.equal(falta('pagamento', est({}, { cupomFiscal: true, cpf: '123.456.789-09' })), null);
    assert.equal(falta('pagamento', est({}, { cupomFiscal: true, cpf: '11222333000181' })), null);
    // O CNPJ com letras que confere (AG0, C4 — o exemplo oficial da Receita): a nota ainda não sai com ele, com o motivo.
    assert.deepEqual(falta('pagamento', est({}, { cupomFiscal: true, cpf: '12.abc.345/01de-35' })), {
      campo: 'cpf',
      mensagem: 'A nota ainda não sai com CNPJ com letras: informe o CPF',
    });
    // Letra que não forma esse CNPJ segue para a conferência dos números, como no servidor: o rótulo não atrapalha.
    assert.equal(falta('pagamento', est({}, { cupomFiscal: true, cpf: 'CPF 123.456.789-09' })), null);
    assert.equal(falta('pagamento', est({}, { cupomFiscal: true, cpf: '12.ABC.345/01DE-36' })).mensagem, 'Confira o CPF ou CNPJ');
  });

  caso('revisar (expresso) confere tudo de uma vez, na ordem entrega → dados → pagamento', () => {
    assert.equal(falta('revisar', est()), null);
    assert.equal(falta('revisar', est({}, { bairroId: '', nome: '', forma: '' })).campo, 'bairroId');
    assert.equal(falta('revisar', est({}, { nome: '', forma: '' })).campo, 'nome');
    assert.equal(falta('revisar', est({}, { forma: '' })).campo, 'forma');
  });

  caso('faltaNoPedido aponta a primeira etapa com pendência', () => {
    const e = ['sacola', 'entrega', 'pagamento'];
    assert.equal(faltaNoPedido(e, est()), null);
    assert.equal(faltaNoPedido(e, est({}, { forma: '' })).etapa, 'pagamento');
    assert.equal(faltaNoPedido(e, est({}, { rua: '', forma: '' })).etapa, 'entrega');
  });

  caso('rótulos do botão e títulos das etapas', () => {
    const r = (p) => rotuloAvancar({ etapa: 'pagamento', proxima: null, mesaDireta: false, isServico: false, isIndustria: false, agendado: false, tipo: 'entrega', ...p });
    assert.equal(r({ etapa: 'sacola', proxima: 'entrega' }), 'Continuar');
    assert.equal(r({ etapa: 'sacola', proxima: 'revisar' }), 'Revisar e pedir');
    assert.equal(r({ etapa: 'entrega', proxima: 'pagamento', tituloProxima: 'Pagamento' }), 'Ir para pagamento');
    assert.equal(r({}), 'Fazer pedido');
    assert.equal(r({ tipo: 'retirada' }), 'Confirmar pedido');
    assert.equal(r({ agendado: true }), 'Agendar pedido');
    assert.equal(r({ etapa: 'sacola', mesaDireta: true }), 'Enviar pedido');
    assert.equal(r({ isIndustria: true }), 'Solicitar orçamento');
    assert.equal(r({ isServico: true }), 'Confirmar agendamento');
    assert.equal(tituloEtapa('entrega', { template: 'fluxo', isServico: false, tipo: 'entrega' }), 'Entrega e contato');
    assert.equal(tituloEtapa('entrega', { template: 'balcao', isServico: false, tipo: 'retirada' }), 'Retirada');
    assert.equal(tituloEtapa('entrega', { template: 'fluxo', isServico: true, tipo: 'retirada' }), 'Atendimento');
  });

  // C8 (22/12/2026): a rua que o mapa do navegador não acha abre a saída pelo BAIRRO, conferida no servidor.
  caso('C8: a busca da rua e a chave da conferência pelo bairro', () => {
    assert.equal(consultaDaRua('', '10', 'Rio'), '');
    assert.equal(consultaDaRua('  Rua das Flores ', ' 10 ', 'Rio de Janeiro'), 'Rua das Flores, 10, Rio de Janeiro, Brasil');
    assert.equal(consultaDaRua('Rua das Flores', '', ''), 'Rua das Flores, Brasil');
    assert.equal(chaveDoBairro(' Rua  A ', '10', 'Centro '), chaveDoBairro('rua a', '10', 'centro'));
    assert.notEqual(chaveDoBairro('Rua A', '10', 'Centro'), chaveDoBairro('Rua A', '12', 'Centro'));
  });

  caso('C8: a saída pelo bairro só com a rua procurada e não achada, ou achada fora sem o bairro', () => {
    const base = { entrega: true, precisaPonto: true, temPonto: false, pontoPelaRua: false, foraPeloPonto: false, ruaProcurada: true };
    assert.equal(pedeBairro(base), true); // procurou e não achou
    assert.equal(pedeBairro({ ...base, ruaProcurada: false }), false); // ainda procurando
    assert.equal(pedeBairro({ ...base, temPonto: true, pontoPelaRua: true, foraPeloPonto: true }), true); // achou fora, sem o bairro
    assert.equal(pedeBairro({ ...base, temPonto: true, pontoPelaRua: true, foraPeloPonto: false }), false); // achou dentro
    assert.equal(pedeBairro({ ...base, temPonto: true, pontoPelaRua: false, foraPeloPonto: true }), false); // o GPS é da casa
    assert.equal(pedeBairro({ ...base, entrega: false }), false);
    assert.equal(pedeBairro({ ...base, precisaPonto: false }), false); // modo bairro: a lista
  });

  caso('C8: a entrega pelo bairro vale como a localização e pede o ponto de referência', () => {
    const semPonto = { bairroId: '', lat: '', lng: '', referencia: '' };
    // Sem a conferência: as duas saídas, e o foco no bairro enquanto ele está vazio.
    const f1 = falta('entrega', est({ areaRaio: true, pedeBairro: true }, semPonto));
    assert.equal(f1.campo, 'bairroDito');
    assert.match(f1.mensagem, /localização ou informe o bairro/);
    assert.equal(falta('entrega', est({ areaRaio: true, pedeBairro: true }, { ...semPonto, bairroDito: 'Centro' })).campo, 'localizacao');
    // Conferida pelo bairro (a rua fora do mapa): a referência é obrigatória.
    const f2 = falta('entrega', est({ areaRaio: true, entregaPeloBairro: { peloBairro: true } }, { ...semPonto, bairroDito: 'Centro' }));
    assert.equal(f2.campo, 'referencia');
    assert.equal(falta('entrega', est({ areaRaio: true, entregaPeloBairro: { peloBairro: true } }, { ...semPonto, referencia: 'Portão azul' })), null);
    // O servidor achou o endereço com o bairro (não "pelo bairro"): sem a referência obrigatória.
    assert.equal(falta('entrega', est({ areaRaio: true, entregaPeloBairro: { peloBairro: false } }, semPonto)), null);
    // O ponto achado pela rua caiu fora: pede o bairro antes de dizer "não entregamos".
    const f3 = falta('entrega', est({ areaRaio: true, pedeBairro: true, foraDaArea: { mapa: true } }, { bairroId: '' }));
    assert.equal(f3.campo, 'bairroDito');
    assert.match(falta('entrega', est({ areaRaio: true, pedeBairro: true, foraDaArea: { mapa: true } }, { bairroId: '', bairroDito: 'Centro' })).mensagem, /fora da nossa área/);
  });

  caso('AP-12: a bebida que só sai para retirar para a entrega antes do endereço, e nunca a retirada nem a mesa', () => {
    const menu = [{ id: 'c', bebidaAlcoolica: { soRetirada: true } }, { id: 'v', bebidaAlcoolica: { soRetirada: false } }, { id: 'x' }];
    const sacola = [{ key: '1', produtoId: 'c', nome: 'Cerveja 600 ml' }, { key: '2', produtoId: 'c', nome: 'Cerveja 600 ml' }, { key: '3', produtoId: 'v', nome: 'Vinho' }, { key: '4', produtoId: 'x', nome: 'Lanche' }, { key: '5', nome: 'Avulso' }];
    const presos = bebida.soParaRetirar(sacola, menu);
    assert.deepEqual(presos.map((i) => i.key), ['1', '2']);
    assert.equal(bebida.textoSoParaRetirar(presos), 'Cerveja 600 ml: na entrega não vai. Na retirada, traga um documento com foto.');
    assert.deepEqual(bebida.soParaRetirar(sacola, [{ id: 'x' }, { id: 'v', bebidaAlcoolica: { soRetirada: false } }]), []);
    assert.deepEqual(falta('entrega', est({ soParaRetirar: 2 }, { rua: '' })), { campo: 'tipo', mensagem: bebida.FALTA_SO_PARA_RETIRAR });
    assert.equal(falta('entrega', est({ soParaRetirar: 2 }, { tipo: 'retirada' })), null);
    assert.equal(falta('entrega', est({ soParaRetirar: 0 })), null);
    assert.equal(falta('sacola', est({ soParaRetirar: 2 })), null);
    // O pedido expresso não passa por cima.
    assert.equal(falta('revisar', est({ soParaRetirar: 1 })).mensagem, bebida.FALTA_SO_PARA_RETIRAR);
  });

  caso('ERR-2187: em dinheiro, a nota do troco ou "Não preciso de troco"; nas outras formas, nada muda', () => {
    const pedir = { campo: 'troco', mensagem: 'Informe o troco ou toque em "Não preciso de troco"' };
    for (const forma of ['Dinheiro', 'dinheiro', 'DINHEIRO (na entrega)', 'entrega']) {
      assert.deepEqual(falta('pagamento', est({ aPagarNaPorta: 48 }, { forma })), pedir, forma);
      assert.deepEqual(falta('pagamento', est({ aPagarNaPorta: 48 }, { forma, troco: '   ' })), pedir, forma);
      assert.equal(falta('pagamento', est({ aPagarNaPorta: 48 }, { forma, semTroco: true })), null, forma);
      assert.equal(falta('pagamento', est({ aPagarNaPorta: 48 }, { forma, troco: '100' })), null, forma);
      assert.match(falta('pagamento', est({ aPagarNaPorta: 48 }, { forma, troco: '20' })).mensagem, /O pedido deu R\$\s48,00: informe uma nota maior ou igual/, forma);
      assert.equal(falta('pagamento', est({ aPagarNaPorta: 48 }, { forma, troco: 'cem' })).mensagem, 'Informe o troco em reais, por exemplo 100', forma);
    }
    for (const forma of ['pix', 'cartao', 'Crédito', 'Débito', 'Vale refeição']) assert.equal(falta('pagamento', est({ aPagarNaPorta: 48 }, { forma, bandeira: 'Credito' })), null, forma);
    // O pedido sem custo e o orçamento da indústria não perguntam; sem o total ainda, só a nota menor deixa de ser conferida.
    assert.equal(falta('pagamento', est({ nadaAPagar: true }, { forma: 'Dinheiro' })), null);
    assert.equal(falta('pagamento', est({ isIndustria: true }, { forma: 'Dinheiro' })), null);
    assert.equal(falta('pagamento', est({ aPagarNaPorta: null }, { forma: 'Dinheiro', troco: '20' })), null);
    // O pedido expresso não passa por cima.
    assert.deepEqual(falta('revisar', est({ aPagarNaPorta: 48 }, { forma: 'Dinheiro' })), pedir);
  });

  caso('ERR-2187: o troco que a tela manda passa pelo servidor, e o que a tela recusa o servidor também recusa', () => {
    for (const aPagar of [0.01, 48, 48.5, 99.99, 100, 187.3])
      for (const nota of ['20', '48,5', '50', '100', '1.000', '99,99', 'R$ 200']) {
        const p = { forma: 'Dinheiro', troco: nota, semTroco: false, aPagar };
        const vai = troco.trocoParaEnviar(p);
        const la = trocoServidor.trocoDoCheckout(vai, aPagar);
        assert.deepEqual(la, { ok: true, troco: vai }, `${nota} em ${aPagar}`);
        if (troco.faltaNoTroco(p)) assert.equal(vai, undefined, `${nota} em ${aPagar}`);
      }
    assert.equal(troco.trocoParaEnviar({ forma: 'Dinheiro', troco: '48', semTroco: false, aPagar: 48 }), undefined);
    assert.equal(troco.trocoParaEnviar({ forma: 'Dinheiro', troco: '100', semTroco: true, aPagar: 48 }), undefined);
    assert.equal(troco.trocoParaEnviar({ forma: 'pix', troco: '100', semTroco: false, aPagar: 48 }), undefined);
    for (const ruim of [20, -5, 'cem', 999999, NaN, {}]) assert.equal(trocoServidor.trocoDoCheckout(ruim, 48).ok, false, String(ruim));
    for (const nada of [undefined, null, '', 0]) assert.deepEqual(trocoServidor.trocoDoCheckout(nada, 48), { ok: true, troco: undefined });
  });

  caso('o bairro atendido só em parte: o nome limpo, a marca na lista e a pergunta pronta para a loja', () => {
    const b = emParte.comNomeCurto({ id: 'b2', nome: 'Vila Exemplo (Parcial Consultar area)', nomeCurto: 'Vila Exemplo', soEmParte: true, taxa: 13 });
    const inteiro = emParte.comNomeCurto({ id: 'b1', nome: 'Centro', taxa: 7 });
    assert.equal(b.nome, 'Vila Exemplo');
    assert.equal(inteiro.nome, 'Centro');
    assert.equal(emParte.bairroNaLista(b), 'Vila Exemplo (só uma parte)');
    assert.equal(emParte.bairroNaLista(inteiro), 'Centro');
    assert.equal(emParte.tituloEmParte(b), 'Entregamos só em parte de Vila Exemplo');
    // O servidor de antes não manda o nome curto: fica o nome do cadastro, sem quebrar.
    assert.equal(emParte.comNomeCurto({ id: 'b3', nome: 'Vila (Parcial)', soEmParte: true, taxa: 1 }).nome, 'Vila (Parcial)');
    const ler = (l) => new URL(l);
    const comRua = ler(emParte.linkParaConfirmar('(21) 90000-0000', b, ' Rua das Flores ', '45'));
    assert.equal(comRua.origin + comRua.pathname, 'https://wa.me/5521900000000');
    assert.equal(comRua.searchParams.get('text'), 'Oi! Vocês entregam neste endereço? Rua das Flores, 45, Vila Exemplo');
    assert.match(ler(emParte.linkParaConfirmar('21900000000', b, '', undefined)).searchParams.get('text'), /Moro em Vila Exemplo/);
    for (const sem of ['', null, undefined, 'sem número']) assert.equal(emParte.linkParaConfirmar(sem, b, 'Rua A', '1'), null);
  });

  caso('a pausa no meio do pedido: a página diz há quantos segundos cada item entrou na sacola', () => {
    let e = sacola.entradasDepois([], 0, 1, 1_000_000);
    e = sacola.entradasDepois(e, 1, 1, 1_005_000); // nada mudou
    e = sacola.entradasDepois(e, 1, 3, 1_060_000);
    e = sacola.entradasDepois(e, 3, 2, 1_070_000); // tirar não mexe
    assert.deepEqual(e, [1_000_000, 1_060_000]);
    assert.deepEqual(sacola.haSegundos(e, 1_120_400), [120, 60]);
    assert.deepEqual(sacola.haSegundos(e, 0), [0, 0]); // o relógio do aparelho voltou: nunca negativo
    assert.deepEqual(sacola.entradasDepois(e, 2, 0, 1_200_000), []);
    let muitas = [];
    for (let i = 0; i < 150; i++) muitas = sacola.entradasDepois(muitas, i, i + 1, i);
    assert.equal(muitas.length, sacola.MAXIMO_DE_ENTRADAS);
    assert.equal(muitas[0], 0);
  });

  console.log(`\n${n} grupos de casos: tudo certo.`);
} finally {
  rmSync(tmp, { recursive: true, force: true });
}
