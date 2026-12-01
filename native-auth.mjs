import { requestFrame, frameBody, fields, clientVersionFields, withBroker, loginContextsRequest, parseLoginContexts, readCatalog, validateEndpoint } from './direct-broker.mjs';

export class AuthenticationError extends Error {
  constructor(code, message, status = 400, serverCode) {
    super(message);
    this.code = code;
    this.status = status;
    if (Number.isInteger(serverCode)) this.serverCode = serverCode;
  }
}

function field(value, name, { optional = false } = {}) {
  if (optional && (value === undefined || value === '')) return '';
  if (typeof value !== 'string' || !value || /[\u0000-\u001f\u007f-\u009f]/.test(value) || Buffer.byteLength(value, 'utf8') > 255)
    throw new AuthenticationError('AUTH_INPUT', `Invalid ${name} field; the supported limit is 255 bytes.`);
  if ([...value].some(character => {
    const point = character.codePointAt(0);
    return point >= 0xd800 && point <= 0xdfff;
  }))
    throw new AuthenticationError('AUTH_ENCODING', 'A login field contains an invalid Unicode character. The data will not be substituted or sent.');
  return value;
}

export function loginTarget(input) {
  if (!input || typeof input !== 'object') throw new AuthenticationError('AUTH_INPUT', 'Missing connection parameters.');
  try { validateEndpoint(input.server, input.port); }
  catch { throw new AuthenticationError('AUTH_INPUT', 'Enter a valid server and broker port.'); }
  if (input.allowPlaintext !== undefined && typeof input.allowPlaintext !== 'boolean')
    throw new AuthenticationError('AUTH_INPUT', 'Consent to unencrypted transmission must be explicit.');
  const repository = field(input.repository, 'repository');
  if (/[\\/]/.test(repository)) throw new AuthenticationError('AUTH_INPUT', 'Invalid repository name.');
  return { server: input.server, port: input.port, repository, ...(input.allowPlaintext === true ? { allowPlaintext: true } : {}) };
}

export function credentials(input) {
  const target = loginTarget(input);
  let username = field(input.username, 'username'), domain = field(input.domain, 'domain', { optional: true });
  const password = field(input.password, 'password', { optional: true });
  if (username.includes('\\')) {
    const parts = username.split('\\');
    if (parts.length !== 2 || !parts[0] || !parts[1] || (domain && domain !== parts[0]))
      throw new AuthenticationError('AUTH_INPUT', 'Enter the username and domain separately or use DOMAIN\\username.');
    [domain, username] = parts;
  }
  if (domain.includes('\\')) throw new AuthenticationError('AUTH_INPUT', 'Invalid domain format.');
  return { ...target, username, domain, password };
}

export function userIdentRequest(input, { operatingSystem } = {}) {
  if (!['windows', 'unix'].includes(operatingSystem))
    throw new AuthenticationError('AUTH_PLATFORM', 'The broker did not report a supported server operating system; credentials will not be sent.', 501);
  const repository = field(input.repository, 'repository'), username = field(input.username, 'username');
  const domain = field(input.domain, 'domain', { optional: true });
  const qualifiedUser = field(operatingSystem === 'windows' && domain ? `${domain}\\${username}` : username, 'qualified username');
  const repositoryLength = Buffer.byteLength(repository, 'utf8');
  const parts = [qualifiedUser, field(input.password, 'password', { optional: true }), username, domain];
  const lengths = parts.map(value => Buffer.byteLength(value, 'utf8'));
  if (repositoryLength > 255 || lengths.some(length => length > 255)) throw new AuthenticationError('AUTH_INPUT', 'Login protocol limit exceeded.');
  const prefixSize = length => length < 255 ? 1 : 3;
  const listLength = 2 + lengths.reduce((sum, length) => sum + prefixSize(length) + length, 0);
  const version = clientVersionFields();
  const bodyLength = version.length + 1 + prefixSize(repositoryLength) + repositoryLength + 3 + listLength;
  const header = requestFrame(0x0102, Buffer.alloc(0));
  const packet = Buffer.alloc(header.length + bodyLength);
  header.copy(packet);
  packet.writeUInt16BE(packet.length, 4);
  let offset = header.length;
  const writeLength = length => {
    if (length < 255) packet[offset++] = length;
    else { packet[offset++] = 0xff; packet.writeUInt16BE(length, offset); offset += 2; }
  };
  version.copy(packet, offset);
  offset += version.length;
  packet[offset++] = 0x5e;
  writeLength(repositoryLength);
  offset += packet.write(repository, offset, repositoryLength, 'utf8');
  packet[offset++] = 0xc3;
  packet.writeUInt16BE(listLength, offset);
  offset += 2;
  packet.writeUInt16BE(4, offset);
  offset += 2;
  parts.forEach((value, index) => {
    writeLength(lengths[index]);
    offset += packet.write(value, offset, lengths[index], 'utf8');
  });
  parts.fill('');
  return packet;
}

async function profile(exchange, repository, operatingSystem, server) {
  const info = parseLoginContexts(await exchange(loginContextsRequest()));
  const record = (await readCatalog(exchange, server)).find(entry => entry.name === repository);
  if (!record) throw new AuthenticationError('AUTH_REPOSITORY', 'The repository was not found on this broker.', 404);
  if (info.mode !== 'client' || !['default', 'user_ident_by_file'].includes(record.authenticationContext) ||
      !info.contexts.includes(record.authenticationContext))
    throw new AuthenticationError('AUTH_MECHANISM', 'This authentication profile is not yet supported. The client only supports UserIdent verification; ADS/Windows SSO is not implemented.', 501);
  if (!['windows', 'unix'].includes(operatingSystem))
    throw new AuthenticationError('AUTH_PLATFORM', 'The broker did not report a supported server operating system; credentials will not be sent.', 501);
  return { context: record.authenticationContext, mechanism: 'UserIdent', operatingSystem };
}

export function publicAuthenticationError(error) {
  if (error instanceof AuthenticationError) return error;
  if (error?.code === 'BROKER_PLATFORM')
    return new AuthenticationError('AUTH_PLATFORM', 'The server operating system does not match the verified profile. Credentials will not be sent.', 501);
  if (error?.serverCode === 7942)
    return new AuthenticationError('AUTH_USER_NOT_FOUND',
      'The server did not find the account in UserIdent (code 7942). For a domain account, check the DOMAIN\\username format and its registration on the server as described in the instructions. This error does not confirm an incorrect password. Credentials were not saved.',
      401, 7942);
  if (error?.serverCode === 7943)
    return new AuthenticationError('AUTH_BAD_PASSWORD',
      'The server rejected the password for the UserIdent account (code 7943). Credentials were not saved.',
      401, 7943);
  if (Number.isInteger(error?.serverCode))
    return new AuthenticationError('AUTH_REJECTED', `The server rejected account verification (code ${error.serverCode}). Credentials were not saved.`, 401, error.serverCode);
  if (/CERT|TLS|SSL|SELF_SIGNED/.test(String(error?.code ?? '')))
    return new AuthenticationError('AUTH_TLS', 'The secure connection could not be verified. Check the TLS port and certificate trust; the password was not sent unencrypted.', 502);
  return new AuthenticationError('AUTH_CONNECTION', 'Direct verification failed. Check the server, port and selected connection method. No automatic connection switch or fallback connector was used.', 502);
}

export async function prepareAuthentication(input, { ca, timeoutMs = 5000 } = {}) {
  try {
    const target = loginTarget(input);
    return await withBroker(target.server, { port: target.port, secure: !target.allowPlaintext, ca, timeoutMs }, async ({ exchange, protocol, encrypted }) => ({
      ...await profile(exchange, target.repository, protocol.operatingSystem, target.server), encrypted, credentialsRequired: true, modelAccessVerified: false,
    }));
  } catch (error) { throw publicAuthenticationError(error); }
}

export async function verifyCredentials(input, { ca, timeoutMs = 5000 } = {}) {
  let packet, value;
  try {
    value = credentials(input);
    return await withBroker(value.server, { port: value.port, secure: !value.allowPlaintext, ca, timeoutMs }, async ({ exchange, protocol, encrypted }) => {
      const authProfile = await profile(exchange, value.repository, protocol.operatingSystem, value.server);
      packet = userIdentRequest(value, authProfile);
      const reply = fields(frameBody(await exchange(packet), 0x0102));
      const user = reply.get(0x02);
      if (!Buffer.isBuffer(user) || !user.length || user.some(byte => byte < 0x20 || byte === 0x7f))
        throw new AuthenticationError('AUTH_RESPONSE', 'The server did not return valid confirmation of the verified account.', 502);
      return { ...authProfile, encrypted, credentialsVerified: true, modelAccessVerified: false, modelReadingSupported: false };
    });
  } catch (error) { throw publicAuthenticationError(error); }
  finally {
    packet?.fill(0);
    if (value) value.password = '';
    if (input && typeof input === 'object') input.password = '';
  }
}
