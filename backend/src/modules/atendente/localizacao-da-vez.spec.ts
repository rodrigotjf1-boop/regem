import { comALocalizacaoDoCliente, localizacaoDaVez } from './atendente.regras';
import { pontoDaLocalizacao } from '../cardapio/robo-consultas';

// A noite de 22/12/2026 (ERR-1894): o cliente mandou a localização duas vezes, a IA chamou a taxa de entrega só com o bairro —
// cortado pelas áreas desenhadas — e respondeu "não bateu com nenhum bairro", com o ponto DENTRO de uma área de entrega.
describe('a localização que o cliente acabou de mandar', () => {
  const LOCAL = '[localização] -22.912345678901,-43.187654321098';

  it('acha a ÚLTIMA localização da vez, no formato que as ferramentas leem', () => {
    expect(localizacaoDaVez(LOCAL)).toBe(LOCAL);
    expect(localizacaoDaVez(`oi\n[localização] -22.1,-43.1\nfica aqui\n${LOCAL}`)).toBe(LOCAL);
    expect(pontoDaLocalizacao(localizacaoDaVez(LOCAL))).toEqual({ lat: -22.912345678901, lng: -43.187654321098 });
    expect(localizacaoDaVez('moro no bairro tal, -22,5 ali')).toBeNull();
    expect(localizacaoDaVez('[localização] 0,0')).toBeNull();
    expect(localizacaoDaVez('[localização] 95.1,-43.2')).toBeNull();
    expect(localizacaoDaVez(null)).toBeNull();
  });

  it('a taxa de entrega só com o bairro ganha a localização da vez (o caso da noite)', () => {
    const entrada = { bairro: 'Bairro Exemplo', rua: '', numero: '', localizacao: '' };
    expect(comALocalizacaoDoCliente('taxa_de_entrega', entrada, LOCAL)).toEqual({ ...entrada, localizacao: LOCAL });
    expect(comALocalizacaoDoCliente('definir_entrega', { tipo: 'entrega', endereco: 0, bairro: 'Bairro Exemplo' }, LOCAL)).toMatchObject({
      localizacao: LOCAL,
    });
  });

  it('não mexe: a IA já mandou a localização, a rua com o número (o endereço escrito vence), o endereço salvo, a retirada', () => {
    const comPonto = { localizacao: '[localização] -22.9,-43.2' };
    expect(comALocalizacaoDoCliente('taxa_de_entrega', comPonto, LOCAL)).toBe(comPonto);
    const escrito = { rua: 'Rua Exemplo', numero: '10', bairro: 'Bairro Exemplo', localizacao: '' };
    expect(comALocalizacaoDoCliente('taxa_de_entrega', escrito, LOCAL)).toBe(escrito);
    const salvo = { tipo: 'entrega', endereco: 2, localizacao: '' };
    expect(comALocalizacaoDoCliente('definir_entrega', salvo, LOCAL)).toBe(salvo);
    const retirada = { tipo: 'retirada', endereco: 0 };
    expect(comALocalizacaoDoCliente('definir_entrega', retirada, LOCAL)).toBe(retirada);
  });

  it('não mexe: sem localização NESTA vez, ou outra ferramenta', () => {
    const entrada = { bairro: 'Bairro Exemplo' };
    expect(comALocalizacaoDoCliente('taxa_de_entrega', entrada, 'entrega no bairro?')).toBe(entrada);
    expect(comALocalizacaoDoCliente('buscar_no_cardapio', { busca: 'x' }, LOCAL)).toEqual({ busca: 'x' });
    expect(comALocalizacaoDoCliente('taxa_de_entrega', null, LOCAL)).toBeNull();
  });
});
