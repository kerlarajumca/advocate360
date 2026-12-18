const cookieName = 'advocate360_demo';
const fullAccess = (user) => user?.role === 'admin';
const cookieOptions = (request) => ({ httpOnly: true, sameSite: 'strict', path: '/api', secure: request.secure });

function getToken(request) {
  return request.headers.cookie?.split(';')
    .map((cookie) => cookie.trim())
    .find((cookie) => cookie.startsWith(`${cookieName}=`))
    ?.slice(cookieName.length + 1);
}

function authController(model) {
  return {
    async login(request, response) {
      const user = await model.authenticate(request.body?.email, request.body?.password);
      if (!user) {
        return response.status(401).json({ error: 'Incorrect email or password.' });
      }
      if (request.body?.clientApp === true && !['company', 'individual'].includes(user.role)) return response.sendStatus(403);
      const remember = request.body?.remember === true;
      const token = await model.create(getToken(request), remember, user);
      if (!token) return response.status(401).json({ error: 'Incorrect email or password.' });
      const options = cookieOptions(request);
      if (remember) options.maxAge = model.rememberLifetime;
      const { passwordHash, ...profile } = user;
      return response.cookie(cookieName, token, options).json(profile);
    },
    async session(request, response) {
      const user = await model.active(getToken(request));
      return user ? response.json(user) : response.sendStatus(401);
    },
    async logout(request, response) {
      await model.remove(getToken(request));
      return response.clearCookie(cookieName, cookieOptions(request)).sendStatus(204);
    },
    async requireAdmin(request, response, next) {
      response.set('Cache-Control', 'no-store');
      const user = await model.active(getToken(request));
      request.workspaceUser = user;
      return fullAccess(user) ? next() : response.sendStatus(user ? 403 : 401);
    },
    async requireCaseReader(request, response, next) {
      response.set('Cache-Control', 'no-store');
      const user = await model.active(getToken(request));
      if (!fullAccess(user) && !['junior', 'clerk'].includes(user?.role)) return response.sendStatus(user ? 403 : 401);
      request.caseReader = fullAccess(user) ? null : user;
      return next();
    },
    async requireIndividual(request, response, next) {
      response.set('Cache-Control', 'no-store');
      const user = await model.active(getToken(request));
      if (user?.role !== 'individual') return response.sendStatus(user ? 403 : 401);
      request.individualId = user.userId;
      return next();
    },
    async requireCallClient(request, response, next) {
      const user = await model.active(getToken(request));
      if (!['company', 'individual'].includes(user?.role)) return response.sendStatus(user ? 403 : 401);
      request.companyId = user.companyId ?? null;
      request.individualId = user.role === 'individual' ? user.userId : null;
      return next();
    },
    async requireCallStaff(request, response, next) {
      const user = await model.active(getToken(request));
      if (!['junior', 'clerk'].includes(user?.role)) return response.sendStatus(user ? 403 : 401);
      request.callStaff = user;
      return next();
    },
    async requireCallParticipant(request, response, next) {
      response.set('Cache-Control', 'no-store');
      const user = await model.active(getToken(request));
      if (!fullAccess(user) && !['company', 'individual', 'junior', 'clerk'].includes(user?.role)) return response.sendStatus(user ? 403 : 401);
      request.callParticipantId = fullAccess(user) ? 'main-advocate' : user.userId ?? user.companyId;
      return next();
    },
    async requireCompany(request, response, next) {
      response.set('Cache-Control', 'no-store');
      const user = await model.active(getToken(request));
      if (user?.role !== 'company') return response.sendStatus(user ? 403 : 401);
      request.companyId = user.companyId;
      return next();
    },
  };
}

module.exports = { authController };
