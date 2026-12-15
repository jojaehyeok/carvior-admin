/** @type {import('next').NextConfig} */

const nextConfig = {
  basePath: '/admin',
  assetPrefix: 'https://carvior.store/admin', // 정적 파일 경로까지 확실히 지정
  reactStrictMode: true,
  transpilePackages: ["antd"],

  /*
    카비어 비즈(biz.carvior.store) 안의 틀에서 이 화면을 연다 — 발주사 패널.

    frame-ancestors 를 적어 두지 않으면 브라우저는 기본적으로 허용하지만,
    앞단(Apache)이 X-Frame-Options 를 붙이는 순간 통째로 막힌다. 여기에 명시해
    두면 적어도 Next 가 내보내는 응답에는 허락이 붙는다.

    'self' 는 **같은 출처만**이라 biz 서브도메인을 덮지 못한다 — 그래서 주소를
    따로 적는다. 아무 데나 열어 주면 안 된다(클릭재킹).
  */
  async headers() {
    const bizOrigin = process.env.BIZ_ORIGIN || 'https://biz.carvior.store';
    return [
      {
        source: '/:path*',
        headers: [
          {
            key: 'Content-Security-Policy',
            value: `frame-ancestors 'self' ${bizOrigin}`,
          },
        ],
      },
    ];
  },
};

module.exports = nextConfig;
