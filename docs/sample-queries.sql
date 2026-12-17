-- ============================================================
-- استعلامات جاهزة — Nile Telecom
-- انسخ أي استعلام من دول والصقه في SQL Console:
--   http://localhost:3000/admin/sql
-- كل الاستعلامات بصيغة MySQL (نفس أسلوب Q1–Q13 في السكريبت المعتمد)
-- والطبقة بترجمها تلقائياً لـ SQLite.
-- ============================================================

-- 1) كل العملاء مع بياناتهم
SELECT Customer_ID, Full_Name, National_ID, Email, City, Governorate, Customer_Status
FROM CUSTOMERS
ORDER BY Customer_ID;

-- 2) أرقام تواصل كل عميل (JOIN)
SELECT c.Full_Name, ccn.Contact_Number
FROM CUSTOMERS c
JOIN CUSTOMER_CONTACT_NUMBERS ccn ON ccn.Customer_ID = c.Customer_ID
ORDER BY c.Customer_ID;

-- 3) الباقات بكل تفاصيلها
SELECT Plan_ID, Plan_Name, Plan_Type, Plan_Price, Validity_Days, Is_Active
FROM PLANS
ORDER BY Plan_ID;

-- 4) مكونات كل باقة (الوحدات المشمولة وسعر وحدة التجاوز)
SELECT p.Plan_Name, st.Service_Name, pa.Included_Units, st.Unit_Label, pa.Extra_Unit_Price
FROM PLAN_ALLOWANCES pa
JOIN PLANS p         ON p.Plan_ID = pa.Plan_ID
JOIN SERVICE_TYPES st ON st.Service_Type_ID = pa.Service_Type_ID
ORDER BY p.Plan_ID, st.Service_Name;

-- 5) رصيد كل عميل محسوب من المعاملات (شحن ناقص خصومات)
SELECT c.Customer_ID, c.Full_Name,
       COALESCE(SUM(CASE WHEN t.Transaction_Type = 'Recharge'      THEN t.Amount
                         WHEN t.Transaction_Type = 'Plan_Purchase'  THEN -t.Amount
                         WHEN t.Transaction_Type = 'Usage_Debit'    THEN -t.Amount
                         ELSE 0 END), 0) AS Balance_EGP
FROM CUSTOMERS c
LEFT JOIN MOBILE_LINES ml ON ml.Customer_ID = c.Customer_ID
LEFT JOIN TRANSACTIONS t  ON t.Line_ID = ml.Line_ID AND t.Transaction_Status = 'Completed'
GROUP BY c.Customer_ID, c.Full_Name
ORDER BY Balance_EGP DESC;

-- 6) المعاملات المالية الأخيرة
SELECT t.Transaction_ID, c.Full_Name, t.Transaction_Type, t.Amount,
       t.Transaction_Status, t.Transaction_Datetime
FROM TRANSACTIONS t
JOIN MOBILE_LINES ml ON ml.Line_ID = t.Line_ID
JOIN CUSTOMERS c     ON c.Customer_ID = ml.Customer_ID
ORDER BY t.Transaction_Datetime DESC
LIMIT 10;

-- 7) استهلاك الخطوط بالتفصيل
SELECT ur.Usage_ID, c.Full_Name, st.Service_Name, ur.Network_Type,
       ur.Usage_Datetime, ur.Consumed_Units
FROM USAGE_RECORDS ur
JOIN MOBILE_LINES ml  ON ml.Line_ID = ur.Line_ID
JOIN CUSTOMERS c      ON c.Customer_ID = ml.Customer_ID
JOIN SERVICE_TYPES st ON st.Service_Type_ID = ur.Service_Type_ID
ORDER BY ur.Usage_Datetime DESC;

-- 8) تذاكر الدعم المفتوحة
SELECT tk.Ticket_ID, c.Full_Name, tk.Subject, tk.Category, tk.Priority, tk.Ticket_Status, tk.Created_Datetime
FROM SUPPORT_TICKETS tk
JOIN CUSTOMERS c ON c.Customer_ID = tk.Customer_ID
WHERE tk.Ticket_Status IN ('Open', 'In_Progress')
ORDER BY tk.Created_Datetime DESC;

-- 9) تحديثات التذاكر مع الموظف المسؤول
SELECT tk.Ticket_ID, tk.Subject, tu.Update_No, e.Full_Name AS Employee_Name,
       tu.Old_Status, tu.New_Status, tu.Update_Datetime
FROM TICKET_UPDATES tu
JOIN SUPPORT_TICKETS tk ON tk.Ticket_ID = tu.Ticket_ID
JOIN EMPLOYEES e        ON e.Employee_ID = tu.Employee_ID
ORDER BY tk.Ticket_ID, tu.Update_No;

-- 10) موظفين كل فرع
SELECT b.Branch_Name, b.City, e.Full_Name, e.Job_Role, e.Employee_Status
FROM EMPLOYEES e
JOIN BRANCHES b ON b.Branch_ID = e.Branch_ID
ORDER BY b.Branch_Name, e.Full_Name;

-- 11) مخزون الأرقام حسب الحالة
SELECT Phone_Number, Number_Status, COUNT(*) OVER (PARTITION BY Number_Status) AS Same_Status_Count
FROM PHONE_NUMBERS
ORDER BY Number_Status, Phone_Number;

-- 12) مخزون الشرائح
SELECT SIM_ID, ICCID, SIM_Type, SIM_Status, Activation_Date
FROM SIM_CARDS
ORDER BY SIM_Status, SIM_ID;

-- 13) الاشتراكات مع الباقة وخط العميل
SELECT c.Full_Name, p.Plan_Name, s.Start_Date, s.Subscription_Status
FROM SUBSCRIPTIONS s
JOIN PLANS p         ON p.Plan_ID = s.Plan_ID
JOIN MOBILE_LINES ml ON ml.Line_ID = s.Line_ID
JOIN CUSTOMERS c     ON c.Customer_ID = ml.Customer_ID
ORDER BY c.Full_Name;

-- 14) عدد التذاكر في كل حالة (تجميعي)
SELECT Ticket_Status, COUNT(*) AS Tickets_Count
FROM SUPPORT_TICKETS
GROUP BY Ticket_Status
ORDER BY Tickets_Count DESC;

-- 15) إجمالي الاستهلاك اليومي
SELECT DATE(Usage_Datetime) AS Usage_Day, SUM(Consumed_Units) AS Total_Units, COUNT(*) AS Records
FROM USAGE_RECORDS
GROUP BY DATE(Usage_Datetime)
ORDER BY Usage_Day DESC;

-- 16) السجل التدقيقي — آخر العمليات الحساسة
SELECT Action, Entity_Type, Entity_ID, Actor_Type, Created_At
FROM Audit_Logs
ORDER BY Created_At DESC
LIMIT 15;

-- 17) حسابات الدخول المسجلة (بدون كلمات المرور)
SELECT Account_ID, Email, Account_Type,
       CASE WHEN Customer_ID IS NOT NULL THEN CONCAT('عميل #', Customer_ID)
            WHEN Employee_ID IS NOT NULL THEN CONCAT('موظف #', Employee_ID)
            ELSE 'غير مرتبط' END AS Linked_To
FROM APP_ACCOUNTS
ORDER BY Account_ID;

-- 18) أعلى العملاء استهلاكاً (إجمالي الوحدات)
SELECT c.Full_Name, st.Service_Name, SUM(ur.Consumed_Units) AS Total_Units
FROM USAGE_RECORDS ur
JOIN MOBILE_LINES ml  ON ml.Line_ID = ur.Line_ID
JOIN CUSTOMERS c      ON c.Customer_ID = ml.Customer_ID
JOIN SERVICE_TYPES st ON st.Service_Type_ID = ur.Service_Type_ID
GROUP BY c.Full_Name, st.Service_Name
ORDER BY Total_Units DESC;
