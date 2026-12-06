import { buildContentDisposition } from './content-disposition.util';

describe('buildContentDisposition', () => {
  it('should produce an attachment with the plain file name', () => {
    expect(buildContentDisposition('aula 1.mp4')).toBe(
      `attachment; filename="aula 1.mp4"; filename*=UTF-8''aula%201.mp4`,
    );
  });

  it('should keep accents in filename* and use an ASCII fallback', () => {
    const header = buildContentDisposition('introdução.mp4');

    expect(header).toContain('filename="introdu__o.mp4"');
    expect(header).toContain("filename*=UTF-8''introdu%C3%A7%C3%A3o.mp4");
  });

  it('should neutralize quotes, backslashes and path separators', () => {
    const header = buildContentDisposition('a"b\\c/d.mp4');

    expect(header).toContain('filename="a_b_c_d.mp4"');
    expect(header).not.toContain('\\');
  });

  it('should strip control characters that could split the header', () => {
    const header = buildContentDisposition('evil\r\nSet-Cookie: x=1.mp4');

    expect(header).not.toMatch(/[\r\n]/);
  });

  it('should encode RFC 5987 reserved characters', () => {
    expect(buildContentDisposition("it's (1).mp4")).toContain(
      "filename*=UTF-8''it%27s%20%281%29.mp4",
    );
  });

  it('should fall back to a default name when nothing is left', () => {
    expect(buildContentDisposition('   ')).toContain('filename="video"');
  });
});
