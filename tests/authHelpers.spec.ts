import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildGoogleAuthProfile,
  isVerifiedGoogleUser,
  mapFirebaseAuthError,
} from '../src/contexts/authHelpers';

test('isVerifiedGoogleUser enforces uid, email, and emailVerified === true', () => {
  assert.equal(isVerifiedGoogleUser(null), false);
  assert.equal(isVerifiedGoogleUser(undefined), false);
  assert.equal(
    isVerifiedGoogleUser({ uid: 'uid-1', email: 'eng@gmail.com', emailVerified: false }),
    false
  );
  assert.equal(
    isVerifiedGoogleUser({ uid: '', email: 'eng@gmail.com', emailVerified: true }),
    false
  );
  assert.equal(
    isVerifiedGoogleUser({ uid: 'uid-1', email: 'invalid-email', emailVerified: true }),
    false
  );
  assert.equal(
    isVerifiedGoogleUser({ uid: 'uid-1', email: 'eng@gmail.com', emailVerified: true }),
    true
  );
});

test('buildGoogleAuthProfile maps real Google user cleanly with offlineMode=false', () => {
  const profile = buildGoogleAuthProfile(
    {
      uid: 'google-uid-42',
      email: 'sobrinhosj@gmail.com',
      displayName: 'José Sobrinho',
      emailVerified: true,
    },
    'cam_provider'
  );
  assert.equal(profile.id, 'google-uid-42');
  assert.equal(profile.email, 'sobrinhosj@gmail.com');
  assert.equal(profile.displayName, 'José Sobrinho');
  assert.equal(profile.provider, 'google');
  assert.equal(profile.role, 'cam_provider');
  assert.equal(profile.offlineMode, false);

  assert.throws(
    () => buildGoogleAuthProfile({ uid: '', email: 'a@b.com' }),
    /UID ou e-mail válido/
  );
});

test('mapFirebaseAuthError translates standard Firebase popup/auth errors cleanly', () => {
  assert.match(
    mapFirebaseAuthError({ code: 'auth/popup-closed-by-user' }),
    /cancelado antes da conclusão/
  );
  assert.match(
    mapFirebaseAuthError({ code: 'auth/popup-blocked' }),
    /Pop-up bloqueado/
  );
  assert.match(
    mapFirebaseAuthError({ code: 'auth/unauthorized-domain' }),
    /Domínio atual não autorizado/
  );
  assert.match(
    mapFirebaseAuthError({ code: 'auth/operation-not-allowed' }),
    /Firebase Console/
  );
  assert.match(
    mapFirebaseAuthError({ code: 'auth/network-request-failed' }),
    /Falha de rede/
  );
  assert.match(
    mapFirebaseAuthError(new Error('Token revoked'), 'Google Drive'),
    /Google Drive: Token revoked/
  );
});
