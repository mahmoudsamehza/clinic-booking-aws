# Seeds synthetic demo users into the deployed stack (run in CloudShell).
import boto3, secrets, datetime
cf = boto3.client('cloudformation')
out = {o['OutputKey']: o['OutputValue'] for o in cf.describe_stacks(StackName='clinic-booking')['Stacks'][0]['Outputs']}
pool, table = out['UserPoolId'], boto3.resource('dynamodb').Table(out['TableName'])
cog = boto3.client('cognito-idp')
pw = 'Demo-' + secrets.token_hex(4) + 'A1!'
now = datetime.datetime.now(datetime.timezone.utc).strftime('%Y-%m-%dT%H:%M:%S.000Z')
people = [
    ('admin@clinic.example', 'Admin User', 'admin', None),
    ('dr.salma@clinic.example', 'Dr. Salma Fathy', 'doctor', 'General practice'),
    ('dr.karim@clinic.example', 'Dr. Karim Adel', 'doctor', 'Pediatrics'),
    ('dr.nour@clinic.example', 'Dr. Nour Hassan', 'doctor', 'Dermatology'),
    ('patient1@clinic.example', 'Omar Test', 'patient', None),
    ('patient2@clinic.example', 'Mona Test', 'patient', None),
    ('patient3@clinic.example', 'Youssef Test', 'patient', None),
]
for email, name, role, spec in people:
    try:
        u = cog.admin_create_user(UserPoolId=pool, Username=email, MessageAction='SUPPRESS', UserAttributes=[
            {'Name': 'email', 'Value': email}, {'Name': 'email_verified', 'Value': 'true'}, {'Name': 'name', 'Value': name}])
    except cog.exceptions.UsernameExistsException:
        print(email, 'exists, skipped'); continue
    sub = next(a['Value'] for a in u['User']['Attributes'] if a['Name'] == 'sub')
    cog.admin_set_user_password(UserPoolId=pool, Username=email, Password=pw, Permanent=True)
    cog.admin_add_user_to_group(UserPoolId=pool, Username=email, GroupName=role)
    item = {'PK': f'USER#{sub}', 'SK': 'PROFILE', 'GSI1PK': f'ROLE#{role}', 'GSI1SK': name.lower(),
            'sub': sub, 'email': email, 'name': name, 'role': role, 'createdAt': now}
    if role == 'doctor':
        item.update(specialty=spec, slotMinutes=30)
        for d in range(5):  # Sun-Thu
            table.put_item(Item={'PK': f'DOCTOR#{sub}', 'SK': f'AVAIL#{d}', 'doctorId': sub, 'weekday': d, 'start': '09:00', 'end': '15:00'})
    if role == 'patient':
        item.update(consentVersion='seed', consentAt=now)
    table.put_item(Item=item)
    print(email, role, 'created')
print('DEMO PASSWORD:', pw)
print('URL:', out['AppUrl'])
